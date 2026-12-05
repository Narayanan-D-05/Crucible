// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface ICrucibleArenaNative {
    function agentOfAccount(address account) external view returns (address);
    function mandateOf(address agent) external view returns (uint256);
}

/// @title MandateGateNative
/// @notice Native-currency variant of MandateGate (for chains where Bloxchain is not deployed, e.g. Hedera EVM).
///         The agent's account calls spend(); amounts above the agent's earned ceiling revert.
/// @dev Units are the chain's native in-contract unit: tinybars on Hedera (msg.value is tinybars inside contracts,
///      18-decimal weibars only on JSON-RPC), wei elsewhere. Tier ceilings are set in the same unit at arena deploy.
contract MandateGateNative is ReentrancyGuard {
    ICrucibleArenaNative public immutable arena;
    mapping(address => uint256) public balanceOf;

    event Deposited(address indexed account, address indexed from, uint256 amount);
    event Spent(address indexed account, address indexed agent, address indexed to, uint256 amount, uint256 ceiling);

    error NotAnAgentAccount();
    error ExceedsMandate(uint256 amount, uint256 ceiling);
    error InsufficientBalance(uint256 balance, uint256 amount);
    error TransferFailed();

    constructor(ICrucibleArenaNative arena_) {
        arena = arena_;
    }

    /// @notice Fund any account's escrow with the native currency.
    function deposit(address account) external payable {
        balanceOf[account] += msg.value;
        emit Deposited(account, msg.sender, msg.value);
    }

    function spend(address payable to, uint256 amount) external nonReentrant {
        address agent = arena.agentOfAccount(msg.sender);
        if (agent == address(0)) revert NotAnAgentAccount();
        uint256 ceiling = arena.mandateOf(agent);
        if (amount > ceiling) revert ExceedsMandate(amount, ceiling);
        uint256 bal = balanceOf[msg.sender];
        if (bal < amount) revert InsufficientBalance(bal, amount);
        balanceOf[msg.sender] = bal - amount;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Spent(msg.sender, agent, to, amount, ceiling);
    }
}
