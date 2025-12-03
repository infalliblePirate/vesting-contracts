//SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "../interfaces/IVesting.sol";

contract SignatureVesting is Ownable, IVesting {
    mapping(bytes => bool) public signatureClaim;
    IERC20 immutable _token;
    uint256 public immutable cliffTimestamp;

    constructor(IERC20 vestedToken, uint256 cliffSeconds) Ownable(msg.sender) {
        _token = vestedToken;
        cliffTimestamp = block.timestamp + cliffSeconds;
    }

    function claimTokens(
        uint256 amount,
        uint256 nonce,
        bytes calldata signature
    ) external {
        if (block.timestamp < cliffTimestamp) {
            revert PeriodNotElapsed();
        }
        if (!canClaimTokens(amount, nonce, signature)) {
            revert CannotClaim();
        }

        signatureClaim[signature] = true;
        _safeTransfer(_token, msg.sender, amount);

        emit Claim(msg.sender, amount);
    }

    function canClaimTokens(
        uint256 amount,
        uint256 nonce,
        bytes calldata signature
    ) private view returns (bool) {
        bytes32 message = keccak256(
            abi.encodePacked(msg.sender, amount, nonce, address(this))
        );
        bytes32 ethHash = toEthSignedMessageHash(message);

        return
            !signatureClaim[signature] &&
            recover(ethHash, signature) == owner();
    }

    function toEthSignedMessageHash(
        bytes32 messageHash
    ) internal pure returns (bytes32) {
        return
            keccak256(
                abi.encodePacked(
                    "\x19Ethereum Signed Message:\n32",
                    messageHash
                )
            );
    }

    function recover(
        bytes32 hash,
        bytes memory signature
    ) internal pure returns (address) {
        require(signature.length == 65, "bad sig length");

        bytes32 r;
        bytes32 s;
        uint8 v;

        assembly {
            r := mload(add(signature, 0x20))
            s := mload(add(signature, 0x40))
            v := byte(0, mload(add(signature, 0x60)))
        }

        return ecrecover(hash, v, r, s);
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
