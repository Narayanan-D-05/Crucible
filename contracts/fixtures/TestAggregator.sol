// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// TEST FIXTURE ONLY (never deployed outside tests). Implements the Chainlink AggregatorV3 getRoundData surface so
/// round-resolution logic can be exercised deterministically with controlled timestamps. Production resolves
/// against real Chainlink feeds; see test/live/sepolia-feed.test.ts for the check against the real Sepolia feed.
contract TestAggregator {
    struct R { int256 answer; uint256 updatedAt; }
    mapping(uint80 => R) public data;

    function push(uint80 roundId, int256 answer) external {
        data[roundId] = R(answer, block.timestamp);
    }

    function getRoundData(uint80 id) external view returns (uint80, int256, uint256, uint256, uint80) {
        R memory r = data[id];
        require(r.updatedAt != 0, "No data present");
        return (id, r.answer, r.updatedAt, r.updatedAt, id);
    }
}
