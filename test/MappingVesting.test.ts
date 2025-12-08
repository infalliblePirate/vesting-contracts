import { expect } from "chai";
import { Signer } from "ethers";
import hre from "hardhat";
import { faker } from "@faker-js/faker"; 

import { ERC20__factory, ERC20, MappingVesting, MappingVesting__factory } from "../typechain-types";

describe("MappingVesting Gas Costs and Functionality", function () {
  let erc20: ERC20;
  let vesting: MappingVesting;
  let owner: Signer;
  let users: Signer[];

  const VESTING_AMOUNT = hre.ethers.parseUnits("10", 18);
  const NUMBER_OF_USERS = 10;
  const CLIFF = 3600;

  before(async () => {
    [owner, ...users] = await hre.ethers.getSigners();
  });

  beforeEach(async () => {
    erc20 = await new ERC20__factory(owner).deploy(18, "Test Token", "TST");
    vesting = await new MappingVesting__factory(owner).deploy(erc20, CLIFF);

    const initialBalance = VESTING_AMOUNT * BigInt(users.slice(0, NUMBER_OF_USERS).length) * 2n;

    await erc20.setMinter(await owner.getAddress());
    await erc20.mint(await owner.getAddress(), initialBalance);
    await erc20.transfer(vesting, initialBalance);
  });

  it("measure the gas cost for multiple users", async function () {
    const usersToVest = users.slice(0, NUMBER_OF_USERS);
    let totalGasUsed = 0n;

    for (let i = 0; i < NUMBER_OF_USERS; i++) {
      const user = usersToVest[i];
      const address = await user.getAddress();

      const tx = await vesting.addTokensTo(address, VESTING_AMOUNT);
      const receipt = await tx.wait();
      const gasUsed = receipt!.gasUsed;

      totalGasUsed += gasUsed;
    }

    console.log(
      `total cost gas for ${NUMBER_OF_USERS} sequential transactions: ${totalGasUsed.toString()} gas`
    );

  });

  it("should successfully vest tokens and allow claiming after the cliff", async function () {
    const beneficiary = users[0];
    const beneficiaryAddress = await beneficiary.getAddress();
    const initialBeneficiaryBalance = await erc20.balanceOf(beneficiaryAddress);

    await expect(vesting.addTokensTo(beneficiaryAddress, VESTING_AMOUNT))
      .to.emit(vesting, "Vest")
      .withArgs(beneficiaryAddress, VESTING_AMOUNT);

    await expect(vesting.connect(beneficiary).claim())
      .to.be.revertedWithCustomError(vesting, "PeriodNotElapsed");

    await hre.ethers.provider.send("evm_increaseTime", [CLIFF + 1]);

    const claimTx = await vesting.connect(beneficiary).claim();

    await expect(claimTx)
      .to.emit(vesting, "Claim")
      .withArgs(beneficiaryAddress, VESTING_AMOUNT);

    const finalBeneficiaryBalance = await erc20.balanceOf(beneficiaryAddress);
    expect(finalBeneficiaryBalance - initialBeneficiaryBalance).to.equal(VESTING_AMOUNT);

    await expect(vesting.connect(beneficiary).claim())
      .to.be.revertedWithCustomError(vesting, "CannotClaim");
  });

  it("should prevent non-owner from adding tokens or withdrawing unclaimed", async function () {
    const nonOwner = users[1];
    const nonOwnerAddress = await nonOwner.getAddress();

    await expect(vesting.connect(nonOwner).addTokensTo(nonOwnerAddress, VESTING_AMOUNT))
      .to.be.reverted;

    await expect(vesting.connect(nonOwner).withdrawUnclaimed(erc20))
      .to.be.reverted;
  });

  async function timeTravel(seconds: number) {
    await hre.ethers.provider.send("evm_increaseTime", [seconds]);
    await hre.ethers.provider.send("evm_mine");
  }

  describe("Property based tests", function () {
    const Fuzz_ITERATIONS = 10;
    let totalVestedSum = 0n;

    beforeEach(async () => {
      totalVestedSum = 0n;

      for (let i = 0; i < Fuzz_ITERATIONS; i++) {
        // random select 
        const userIndex = faker.number.int({ min: 0, max: 9 });
        const beneficiary = users[userIndex];

        // random vesting amount up to 100 
        const randomAmount = hre.ethers.parseUnits(
          faker.number.float({ min: 0.01, max: 100, precision: 0.01 }).toString(),
          18
        );

        if (randomAmount > 0n) {
          await vesting.addTokensTo(await beneficiary.getAddress(), randomAmount);
          totalVestedSum += randomAmount;
        }
      }

      await timeTravel(CLIFF + 1);
    });

    it("should maintain token circulation after multiple claims", async function () {
      let totalClaimedInRun = 0n;
      const initialVestingBalance = await erc20.balanceOf(vesting.target);

      for (let i = 0; i < 5; i++) {
        const beneficiary = users[i];
        const beneficiaryAddress = await beneficiary.getAddress();
        const vestingAmount = await vesting.tokensToClaim(beneficiaryAddress);

        if (vestingAmount > 0n) {
          const initialUserBalance = await erc20.balanceOf(beneficiaryAddress);

          await vesting.connect(beneficiary).claim();
          const finalUserBalance = await erc20.balanceOf(beneficiaryAddress);

          expect(finalUserBalance - initialUserBalance).to.equal(vestingAmount);

          totalClaimedInRun += vestingAmount;
        }
      }

      const finalVestingBalance = await erc20.balanceOf(vesting.target);

      expect(initialVestingBalance - finalVestingBalance).to.equal(totalClaimedInRun, "token circulation failed");
    });

    it("shoukd zero out tokensToClaim for a user after a successful claim", async function () {
      const beneficiary = users[faker.number.int({ min: 0, max: 9 })];
      const address = await beneficiary.getAddress();
      const amountBeforeClaim = await vesting.tokensToClaim(address);

      if (amountBeforeClaim === 0n) {
        await expect(vesting.connect(beneficiary).claim())
          .to.be.revertedWithCustomError(vesting, "CannotClaim");
        return;
      }

      await vesting.connect(beneficiary).claim();

      const amountAfterClaim = await vesting.tokensToClaim(address);
      expect(amountAfterClaim).to.equal(0n, "Tokens to claim was not zeroed after claim");
    });

    it("should revert with CannotClaim for unvested addresses", async function () {
      const unvestedUser = users[faker.number.int({ min: 10, max: 19 })];

      await expect(vesting.connect(unvestedUser).claim())
        .to.be.revertedWithCustomError(vesting, "CannotClaim");
    });

    // not sure if this is a good idea, a token owner potentially can create something like a rug pull with this func, but we don't lose
    it("should allow owner to withdraw all remaining funds if using the vesting token address", async function () { 
      const initialContractBalance = await erc20.balanceOf(vesting.target);
      const initialOwnerBalance = await erc20.balanceOf(await owner.getAddress());

      await vesting.withdrawUnclaimed(erc20.target);

      const finalContractBalance = await erc20.balanceOf(vesting.target);
      const finalOwnerBalance = await erc20.balanceOf(await owner.getAddress());

      expect(finalContractBalance).to.equal(0n, "all the remaining vesting funds should be withdrawn by the owner");
      expect(finalOwnerBalance).to.equal(initialOwnerBalance + initialContractBalance, "owner's balance did not increase by contract balance");
    });
  });
});