// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

interface ICrucibleArena {
    function agentOfAccount(address account) external view returns (address);
    function mandateOf(address agent) external view returns (uint256);
}

/// @title MandateGate
/// @notice The only whitelisted target of an agent's governed account. Holds escrowed funds per account and
///         refuses any single action larger than the agent's earned ceiling.
/// @dev Bloxchain governs WHO may call and WHICH selector; this contract enforces HOW MUCH.
contract MandateGate {
    using SafeERC20 for IERC20;

    ICrucibleArena public immutable arena;
    IERC20 public immutable asset;
    mapping(address => uint256) public balanceOf;

    event Deposited(address indexed account, address indexed from, uint256 amount);
    event Spent(address indexed account, address indexed agent, address indexed to, uint256 amount, uint256 ceiling);

    error NotAnAgentAccount();
    error ExceedsMandate(uint256 amount, uint256 ceiling);
    error InsufficientBalance(uint256 balance, uint256 amount);

    constructor(ICrucibleArena arena_, IERC20 asset_) {
        arena = arena_;
        asset = asset_;
    }

    /// @notice Fund any governed account's escrow.
    function deposit(address account, uint256 amount) external {
        balanceOf[account] += amount;
        asset.safeTransferFrom(msg.sender, address(this), amount);
        emit Deposited(account, msg.sender, amount);
    }

    /// @notice Called by the governed account. Reverts if amount exceeds the agent's current mandate.
    function spend(address to, uint256 amount) external {
        address agent = arena.agentOfAccount(msg.sender);
        if (agent == address(0)) revert NotAnAgentAccount();
        uint256 ceiling = arena.mandateOf(agent);
        if (amount > ceiling) revert ExceedsMandate(amount, ceiling);
        uint256 bal = balanceOf[msg.sender];
        if (bal < amount) revert InsufficientBalance(bal, amount);
        balanceOf[msg.sender] = bal - amount;
        asset.safeTransfer(to, amount);
        emit Spent(msg.sender, agent, to, amount, ceiling);
    }
}
