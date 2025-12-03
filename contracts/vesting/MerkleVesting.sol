// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

import "../interfaces/IVesting.sol";

contract MerkleVesting is IVesting, Ownable {
    IERC20 private _token;
    uint256 public immutable cliffTime;
    bytes32 private _merkleRoot;
    mapping(address => bool) isClaimed;

    constructor(address erc20, uint256 cliff) payable Ownable(msg.sender) {
        _token = IERC20(erc20);
        cliffTime = block.timestamp + cliff;
    }

    function updateRoot(bytes32 merkleRoot) external onlyOwner {
        _merkleRoot = merkleRoot;
    }

    function claim(uint256 amount, bytes32[] calldata merkleProof) external {
        if (!verifyBeneficiary(merkleProof, amount)) {
            revert CannotClaim();
        }
        if (block.timestamp < cliffTime) {
            revert PeriodNotElapsed();
        }
        isClaimed[msg.sender] = true;
        _safeTransfer(_token, msg.sender, amount);

        emit Claim(msg.sender, amount);
    }

    function verifyBeneficiary(
        bytes32[] calldata merkleProof,
        uint256 amount
    ) private view returns (bool) {
        return
            !isClaimed[msg.sender] &&
            MerkleProof.verify(
                merkleProof,
                _merkleRoot,
                keccak256(abi.encodePacked(msg.sender, amount))
            );
    }

    function _safeTransfer(IERC20 erc20, address to, uint256 amount) internal {
        (bool success, bytes memory data) = address(erc20).call(
            abi.encodeWithSelector(IERC20.transfer.selector, to, amount)
        );

        require(
            success && (data.length == 0 || abi.decode(data, (bool))),
            "Token transfer failed"
        );
    }
}
