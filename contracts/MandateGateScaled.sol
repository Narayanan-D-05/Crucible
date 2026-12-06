// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface ICrucibleArenaScaled {
    function agentOfAccount(address account) external view returns (address);
    function mandateOf(address agent) external view returns (uint256);
    function tierOf(address agent) external view returns (uint256);
    function tierCount() external view returns (uint256);
    function tierMinRating(uint256 tier) external view returns (int256);
    function agents(address agent) external view returns (uint8 status, address account, int256 rating, uint32 rounds, string memory uaid, string memory ensName);
}

/// @title MandateGateScaled
/// @notice The spending gate with a ceiling that keeps rising with the rating instead of stopping at the top tier.
///         Below the top tier the ceiling is the arena's tier ceiling. At the top tier it grows by `stepAmount` for every
///         `ratingPerStep` rating points above the tier's threshold, up to `cap`. It is still a pure function of the rating:
///         no admin can raise it, and it falls again when the rating falls.
/// @dev Units are the chain's native in-contract unit (tinybars on Hedera), the same as the arena's tier ceilings.
contract MandateGateScaled is ReentrancyGuard {
    ICrucibleArenaScaled public immutable arena;
    uint256 public immutable stepAmount;
    uint256 public immutable ratingPerStep;
    uint256 public immutable cap;
    mapping(address => uint256) public balanceOf;

    event Deposited(address indexed account, address indexed from, uint256 amount);
    event Spent(address indexed account, address indexed agent, address indexed to, uint256 amount, uint256 ceiling);

    error NotAnAgentAccount();
    error ExceedsMandate(uint256 amount, uint256 ceiling);
    error InsufficientBalance(uint256 balance, uint256 amount);
    error TransferFailed();
    error BadParameters();

    constructor(ICrucibleArenaScaled arena_, uint256 stepAmount_, uint256 ratingPerStep_, uint256 cap_) {
        if (ratingPerStep_ == 0 || cap_ == 0) revert BadParameters();
        arena = arena_;
        stepAmount = stepAmount_;
        ratingPerStep = ratingPerStep_;
        cap = cap_;
    }

    /// @notice The agent's current per-action ceiling. Zero if the agent is not active.
    function ceilingOf(address agent) public view returns (uint256) {
        uint256 base = arena.mandateOf(agent);
        if (base == 0) return 0;
        uint256 top = arena.tierCount() - 1;
        if (arena.tierOf(agent) != top) return base;
        (, , int256 rating, , , ) = arena.agents(agent);
        int256 above = rating - arena.tierMinRating(top);
        uint256 steps = above > 0 ? uint256(above) / ratingPerStep : 0;
        uint256 scaled = base + steps * stepAmount;
        return scaled > cap ? cap : (scaled < base ? base : scaled);
    }

    /// @notice Fund any account's escrow with the native currency.
    function deposit(address account) external payable {
        balanceOf[account] += msg.value;
        emit Deposited(account, msg.sender, msg.value);
    }

    function spend(address payable to, uint256 amount) external nonReentrant {
        address agent = arena.agentOfAccount(msg.sender);
        if (agent == address(0)) revert NotAnAgentAccount();
        uint256 ceiling = ceilingOf(agent);
        if (amount > ceiling) revert ExceedsMandate(amount, ceiling);
        uint256 bal = balanceOf[msg.sender];
        if (bal < amount) revert InsufficientBalance(bal, amount);
        balanceOf[msg.sender] = bal - amount;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Spent(msg.sender, agent, to, amount, ceiling);
    }
}
