// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IVesting {
    error PeriodNotElapsed();
    error CannotClaim();

    event Claim(address indexed claimer, uint256 amount);
    event Vest(address indexed claimer, uint256 amount);
}
