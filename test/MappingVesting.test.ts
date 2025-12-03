import { expect } from "chai";
import { Signer } from "ethers";
import hre from "hardhat";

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
});