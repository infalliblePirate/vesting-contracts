import { expect } from "chai";
import { Signer } from "ethers";
import hre from "hardhat";
import { MerkleTree } from 'merkletreejs';
import { keccak256 } from 'ethers';

import { ERC20, MerkleVesting } from "../typechain-types";

async function timeTravel(seconds: number) {
    await hre.ethers.provider.send("evm_increaseTime", [seconds]);
    await hre.ethers.provider.send("evm_mine");
}

describe("MerkleVesting tests", function () {
    let erc20: ERC20;
    let vesting: MerkleVesting;
    let owner: Signer;
    let user1: Signer, user2: Signer, user3: Signer, notBeneficiary: Signer;

    const CLIFF = 3600;
    const TOTAL_FUNDS = hre.ethers.parseUnits("1000000", 18);

    const VESTING_DATA = [
        { address: '0x1000000000000000000000000000000000000001', amount: 1000n }, // user1
        { address: '0x2000000000000000000000000000000000000002', amount: 500n },  // user2
    ];
    let merkleRoot: string;
    let user1Proof: string[];

    before(async () => {
        [owner, user1, user2, user3, notBeneficiary] = await hre.ethers.getSigners();

        VESTING_DATA[0].address = await user1.getAddress();
        VESTING_DATA[1].address = await user2.getAddress();

        const leaves = VESTING_DATA.map(x =>
            keccak256(hre.ethers.solidityPacked(['address', 'uint256'], [x.address, x.amount]))
        );
        const tree = new MerkleTree(leaves, keccak256, { sortPairs: true });
        merkleRoot = tree.getHexRoot();

        user1Proof = tree.getHexProof(leaves[0]);
    });


    beforeEach(async () => {
        const ERC20Factory = await hre.ethers.getContractFactory("ERC20");
        erc20 = await ERC20Factory.deploy(18, "Test Token", "TST");

        const VestingFactory = await hre.ethers.getContractFactory("MerkleVesting");
        vesting = await VestingFactory.deploy(erc20.target, CLIFF);

        const initialSupplyNeeded = TOTAL_FUNDS;

        const ownerAddress = await owner.getAddress();

        await erc20.setMinter(ownerAddress);
        await erc20.connect(owner).mint(ownerAddress, initialSupplyNeeded);

        await vesting.updateRoot(merkleRoot);

        await erc20.transfer(vesting.target, TOTAL_FUNDS);
    });


    it("should allow claim only after cliff with a valid proof", async function () {
        const amount = VESTING_DATA[0].amount;
        const userAddress = await user1.getAddress();

        await expect(vesting.connect(user1).claim(amount, user1Proof))
            .to.be.revertedWithCustomError(vesting, "PeriodNotElapsed");

        await timeTravel(CLIFF + 1);
        const initialBalance = await erc20.balanceOf(userAddress);

        await vesting.connect(user1).claim(amount, user1Proof);

        expect(await erc20.balanceOf(userAddress)).to.equal(initialBalance + amount);
        expect(await vesting.isClaimed(userAddress)).to.be.true;
    });

    it("should revert if the beneficiary is to claim twice", async function () {
        const amount = VESTING_DATA[0].amount;
        await timeTravel(CLIFF + 1);

        await vesting.connect(user1).claim(amount, user1Proof);

        await expect(vesting.connect(user1).claim(amount, user1Proof))
            .to.be.revertedWithCustomError(vesting, "CannotClaim");
    });

    it("should revert if proof or amount is incorrect", async function () {
        await timeTravel(CLIFF + 1);

        await expect(vesting.connect(user1).claim(VESTING_DATA[1].amount, user1Proof))
            .to.be.revertedWithCustomError(vesting, "CannotClaim");

        const user2Proof = new MerkleTree(
            VESTING_DATA.map(x => keccak256(hre.ethers.solidityPacked(['address', 'uint256'], [x.address, x.amount]))),
            keccak256,
            { sortPairs: true }
        ).getHexProof(keccak256(hre.ethers.solidityPacked(['address', 'uint256'], [VESTING_DATA[1].address, VESTING_DATA[1].amount])));

        await expect(vesting.connect(user1).claim(VESTING_DATA[0].amount, user2Proof))
            .to.be.revertedWithCustomError(vesting, "CannotClaim");
    });

    describe("Propety based tests", async () => {
        it("PBT1: Claimed flag should only be true after successful claim", async function () {
            const claimedBefore = await vesting.isClaimed(await user1.getAddress());
            expect(claimedBefore).to.be.false;

            await timeTravel(CLIFF + 1);
            try {
                await vesting.connect(user1).claim(VESTING_DATA[0].amount, user1Proof);
            } catch { }

            const claimedAfter = await vesting.isClaimed(await user1.getAddress());
            expect(claimedAfter).to.be.true;
        });

        it("PBT2: Non-beneficiary cannot claim any funds", async function () {
            await timeTravel(CLIFF + 1);

            const fakeProof: string[] = [];

            await expect(vesting.connect(notBeneficiary).claim(100n, fakeProof))
                .to.be.revertedWithCustomError(vesting, "CannotClaim");
        });

        it("PBT3: Vesting contract balance never increases after deployment", async function () {
            const initialBalance = await erc20.balanceOf(vesting.target);

            await timeTravel(CLIFF + 1);

            await vesting.connect(user1).claim(VESTING_DATA[0].amount, user1Proof);

            const leaves = VESTING_DATA.map(x =>
                keccak256(hre.ethers.solidityPacked(['address', 'uint256'], [x.address, x.amount]))
            );
            const tree = new MerkleTree(leaves, keccak256, { sortPairs: true });
            const user2Proof = tree.getHexProof(leaves[1]);

            await vesting.connect(user2).claim(VESTING_DATA[1].amount, user2Proof);

            await expect(
                vesting.connect(user3).claim(999n, [])
            ).to.be.revertedWithCustomError(vesting, "CannotClaim");

            const currentBalance = await erc20.balanceOf(vesting.target);
            expect(currentBalance).to.be.lte(initialBalance);
        });
    });


});