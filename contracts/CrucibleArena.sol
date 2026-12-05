// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

interface IAggregatorV3 {
    function getRoundData(uint80 _roundId)
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}

/// @title CrucibleArena
/// @notice Agents commit to a probability forecast before a Chainlink-resolved event, reveal, and are scored by
///         Brier calibration. The resulting rating mechanically determines a per-action spending ceiling.
/// @dev The operator can create rounds and withdraw fees. It cannot change outcomes, scores, tiers or ceilings.
contract CrucibleArena is Ownable {
    // ---------------------------------------------------------------- types
    enum Status { None, Active, Pruned }

    struct Agent {
        Status status;
        address account;     // governed account allowed to spend through MandateGate
        int256 rating;       // sum of per-round skill points
        uint32 rounds;       // settled rounds
        string uaid;         // HCS-14 universal agent id
        string ensName;      // e.g. alice.crucible.eth
    }

    struct Round {
        string question;
        address feed;        // Chainlink AggregatorV3
        int256 strike;       // in feed decimals; YES iff answer >= strike
        uint64 commitDeadline;
        uint64 revealDeadline;
        uint64 resolveAt;
        uint256 entryFee;
        bool resolved;
        bool outcome;
        int256 resolvedAnswer;
        uint80 resolvedFeedRound;
    }

    struct Entry {
        bytes32 commitment;
        bool revealed;
        bool settled;
        uint16 probBps;      // probability of YES in basis points
        bytes32 reasoningHash;
    }

    // ------------------------------------------------------------ constants
    uint256 public constant BPS = 10_000;
    int256 public constant BASELINE = 2_500;           // brier of an always-50% forecast
    int256 public constant UNREVEALED_SKILL = -7_500;  // equals the worst possible forecast

    // ------------------------------------------------------------- storage
    int256[] public tierMinRating;     // tierMinRating[0] is unused (tier 0 is the floor)
    uint256[] public tierCeiling;      // per-action ceiling, in asset base units
    uint32 public immutable pruneMinRounds;
    int256 public immutable pruneBelow;

    uint256 public roundCount;
    mapping(uint256 => Round) public rounds;
    mapping(uint256 => mapping(address => Entry)) public entries;
    mapping(address => Agent) public agents;
    mapping(address => address) public agentOfAccount;
    uint256 public feesAccrued;

    // -------------------------------------------------------------- events
    event AgentRegistered(address indexed agent, address indexed account, string uaid, string ensName);
    event ProfileUpdated(address indexed agent, string uaid, string ensName);
    event AccountChanged(address indexed agent, address indexed account);
    event AgentPruned(address indexed agent, int256 rating);
    event RoundCreated(uint256 indexed roundId, string question, address feed, int256 strike,
        uint64 commitDeadline, uint64 revealDeadline, uint64 resolveAt, uint256 entryFee);
    event Committed(uint256 indexed roundId, address indexed agent, bytes32 commitment);
    event Revealed(uint256 indexed roundId, address indexed agent, uint16 probBps, bytes32 reasoningHash, bytes32 nonce);
    event Resolved(uint256 indexed roundId, bool outcome, int256 answer, uint80 feedRoundId);
    event Settled(uint256 indexed roundId, address indexed agent, int256 skill, int256 newRating, bool revealed);

    // -------------------------------------------------------------- errors
    error BadTiers();
    error AlreadyRegistered();
    error AccountTaken();
    error NotActive();
    error BadRoundParams();
    error NoSuchRound();
    error WrongPhase();
    error WrongFee();
    error AlreadyCommitted();
    error NotCommitted();
    error AlreadyRevealed();
    error BadProbability();
    error CommitmentMismatch();
    error AlreadyResolved();
    error NotResolved();
    error AlreadySettled();
    error TooEarly();
    error FeedRoundInvalid();
    error NotPrunable();
    error TransferFailed();

    constructor(
        address owner_,
        int256[] memory minRatings,
        uint256[] memory ceilings,
        uint32 pruneMinRounds_,
        int256 pruneBelow_
    ) Ownable(owner_) {
        if (minRatings.length == 0 || minRatings.length != ceilings.length) revert BadTiers();
        for (uint256 i = 1; i < minRatings.length; i++) {
            if (minRatings[i] <= minRatings[i - 1] && i > 1) revert BadTiers();
            if (ceilings[i] <= ceilings[i - 1]) revert BadTiers();
        }
        tierMinRating = minRatings;
        tierCeiling = ceilings;
        pruneMinRounds = pruneMinRounds_;
        pruneBelow = pruneBelow_;
    }

    // --------------------------------------------------------- registration
    /// @notice An agent (msg.sender) registers with its governed account. Open entry.
    function register(address account, string calldata uaid, string calldata ensName) external {
        if (agents[msg.sender].status != Status.None) revert AlreadyRegistered();
        if (account == address(0) || agentOfAccount[account] != address(0)) revert AccountTaken();
        agents[msg.sender] = Agent(Status.Active, account, 0, 0, uaid, ensName);
        agentOfAccount[account] = msg.sender;
        emit AgentRegistered(msg.sender, account, uaid, ensName);
    }

    /// @notice Rebind the agent's governed account (rating and status are unaffected).
    function setAccount(address newAccount) external {
        Agent storage a = agents[msg.sender];
        if (a.status != Status.Active) revert NotActive();
        if (newAccount == address(0) || agentOfAccount[newAccount] != address(0)) revert AccountTaken();
        delete agentOfAccount[a.account];
        a.account = newAccount;
        agentOfAccount[newAccount] = msg.sender;
        emit AccountChanged(msg.sender, newAccount);
    }

    /// @notice Update the agent's identity strings (HCS-14 UAID / ENS name). Rating and status are unaffected.
    function setProfile(string calldata uaid, string calldata ensName) external {
        Agent storage a = agents[msg.sender];
        if (a.status != Status.Active) revert NotActive();
        a.uaid = uaid;
        a.ensName = ensName;
        emit ProfileUpdated(msg.sender, uaid, ensName);
    }

    // -------------------------------------------------------------- rounds
    function createRound(
        string calldata question,
        address feed,
        int256 strike,
        uint64 commitDeadline,
        uint64 revealDeadline,
        uint64 resolveAt,
        uint256 entryFee
    ) external onlyOwner returns (uint256 id) {
        if (
            feed == address(0) || commitDeadline <= block.timestamp || revealDeadline <= commitDeadline
                || resolveAt < revealDeadline
        ) revert BadRoundParams();
        id = ++roundCount;
        rounds[id] = Round(question, feed, strike, commitDeadline, revealDeadline, resolveAt, entryFee, false, false, 0, 0);
        emit RoundCreated(id, question, feed, strike, commitDeadline, revealDeadline, resolveAt, entryFee);
    }

    /// @notice Commitment = sha256(abi.encodePacked(roundId, agent, probBps, reasoningHash, nonce)).
    function commit(uint256 roundId, bytes32 commitment) external payable {
        Round storage r = _round(roundId);
        if (agents[msg.sender].status != Status.Active) revert NotActive();
        if (block.timestamp >= r.commitDeadline) revert WrongPhase();
        if (msg.value != r.entryFee) revert WrongFee();
        Entry storage e = entries[roundId][msg.sender];
        if (e.commitment != bytes32(0)) revert AlreadyCommitted();
        if (commitment == bytes32(0)) revert CommitmentMismatch();
        e.commitment = commitment;
        feesAccrued += msg.value;
        emit Committed(roundId, msg.sender, commitment);
    }

    function reveal(uint256 roundId, uint16 probBps, bytes32 reasoningHash, bytes32 nonce) external {
        Round storage r = _round(roundId);
        if (block.timestamp < r.commitDeadline || block.timestamp >= r.revealDeadline) revert WrongPhase();
        Entry storage e = entries[roundId][msg.sender];
        if (e.commitment == bytes32(0)) revert NotCommitted();
        if (e.revealed) revert AlreadyRevealed();
        if (probBps > BPS) revert BadProbability();
        if (commitmentOf(roundId, msg.sender, probBps, reasoningHash, nonce) != e.commitment) revert CommitmentMismatch();
        e.revealed = true;
        e.probBps = probBps;
        e.reasoningHash = reasoningHash;
        emit Revealed(roundId, msg.sender, probBps, reasoningHash, nonce);
    }

    /// @notice Anyone resolves by naming the FIRST Chainlink round updated at/after resolveAt.
    function resolve(uint256 roundId, uint80 feedRoundId) external {
        Round storage r = _round(roundId);
        if (r.resolved) revert AlreadyResolved();
        if (block.timestamp < r.resolveAt) revert TooEarly();
        // phase id in high bits, aggregator round in low 64 bits: need a predecessor inside the same phase
        if (uint64(feedRoundId) <= 1) revert FeedRoundInvalid();
        (, int256 answer,, uint256 updatedAt,) = IAggregatorV3(r.feed).getRoundData(feedRoundId);
        (,,, uint256 prevUpdatedAt,) = IAggregatorV3(r.feed).getRoundData(feedRoundId - 1);
        if (answer <= 0 || updatedAt < r.resolveAt || prevUpdatedAt >= r.resolveAt) revert FeedRoundInvalid();
        r.resolved = true;
        r.outcome = answer >= r.strike;
        r.resolvedAnswer = answer;
        r.resolvedFeedRound = feedRoundId;
        emit Resolved(roundId, r.outcome, answer, feedRoundId);
    }

    /// @notice Score one agent for one resolved round. Permissionless and idempotent.
    function settle(uint256 roundId, address agent) external {
        Round storage r = _round(roundId);
        if (!r.resolved) revert NotResolved();
        Entry storage e = entries[roundId][agent];
        if (e.commitment == bytes32(0)) revert NotCommitted();
        if (e.settled) revert AlreadySettled();
        e.settled = true;
        int256 skill = e.revealed ? skillOf(e.probBps, r.outcome) : UNREVEALED_SKILL;
        Agent storage a = agents[agent];
        a.rating += skill;
        a.rounds += 1;
        emit Settled(roundId, agent, skill, a.rating, e.revealed);
    }

    /// @notice Cut an agent that is below the floor. Permissionless.
    function prune(address agent) external {
        Agent storage a = agents[agent];
        if (a.status != Status.Active || a.rounds < pruneMinRounds || a.rating > pruneBelow) revert NotPrunable();
        a.status = Status.Pruned;
        emit AgentPruned(agent, a.rating);
    }

    function withdrawFees(address payable to) external onlyOwner {
        uint256 amt = feesAccrued;
        feesAccrued = 0;
        (bool ok,) = to.call{value: amt}("");
        if (!ok) revert TransferFailed();
    }

    // --------------------------------------------------------------- views
    function commitmentOf(uint256 roundId, address agent, uint16 probBps, bytes32 reasoningHash, bytes32 nonce)
        public
        pure
        returns (bytes32)
    {
        return sha256(abi.encodePacked(roundId, agent, probBps, reasoningHash, nonce));
    }

    /// @return skill baseline minus brier, in [-7500, 2500]. All integer math.
    function skillOf(uint16 probBps, bool outcome) public pure returns (int256) {
        int256 o = outcome ? int256(BPS) : int256(0);
        int256 d = int256(uint256(probBps)) - o;
        return BASELINE - (d * d) / int256(BPS);
    }

    function tierOf(address agent) public view returns (uint256 tier) {
        int256 rating = agents[agent].rating;
        for (uint256 i = tierMinRating.length - 1; i > 0; i--) {
            if (rating >= tierMinRating[i]) return i;
        }
        return 0;
    }

    /// @notice Per-action spending ceiling; a pure function of rating and status.
    function mandateOf(address agent) public view returns (uint256) {
        if (agents[agent].status != Status.Active) return 0;
        return tierCeiling[tierOf(agent)];
    }

    function tierCount() external view returns (uint256) {
        return tierCeiling.length;
    }

    function _round(uint256 id) internal view returns (Round storage r) {
        if (id == 0 || id > roundCount) revert NoSuchRound();
        r = rounds[id];
    }
}
