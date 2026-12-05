// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// TEST FIXTURE ONLY: 6-decimal USD stand-in token for the MandateGate asset parameter.
contract TestUSD is ERC20 {
    constructor() ERC20("Test USD", "tUSD") {}
    function decimals() public pure override returns (uint8) { return 6; }
    function mint(address to, uint256 amt) external { _mint(to, amt); }
}
