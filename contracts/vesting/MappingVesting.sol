// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import "../interfaces/IVesting.sol";

contract MappingVesting is IVesting, Ownable {
    IERC20 private _token;
    uint256 public immutable cliffTime;
    mapping(address => uint256) public tokensToClaim;

    constructor(address erc20, uint256 cliff) payable Ownable(msg.sender) {
        _token = IERC20(erc20);
        cliffTime = block.timestamp + cliff;
    }

    function addTokensTo(
        address beneficiary,
        uint256 amount
    ) external onlyOwner {
        tokensToClaim[beneficiary] += amount;

        emit Vest(beneficiary, amount);
    }

    function claim() external {
        if (block.timestamp < cliffTime) {
            revert PeriodNotElapsed();
        }
        if (tokensToClaim[msg.sender] == 0) {
            revert CannotClaim();
        }
        uint256 tokens = tokensToClaim[msg.sender];
        tokensToClaim[msg.sender] = 0;
        _safeTransfer(_token, msg.sender, tokens);

        emit Claim(msg.sender, tokens);
    }

    function withdrawUnclaimed(address token) external onlyOwner {
        uint256 balance = IERC20(token).balanceOf(address(this));
        IERC20(token).transfer(owner(), balance);
    }


    function _safeTransfer(IERC20 erc20, address to, uint256 amount) internal {
        (bool success, bytes memory data) = address(erc20).call(
            abi.encodeWithSelector(IERC20.transfer.selector, to, amount)
        );

        require(
            success && (data.length == 0 || abi.decode(data, (bool))),
            "token transfer failed"
        );
    }
}
