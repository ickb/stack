import { ccc } from "@ckb-ccc/core";
import { capacityCell, script } from "@ickb/testkit";
import { DAO, ICKB_LOGIC, ICKB_UDT, OWNED_OWNER } from "../../../../src/constants.ts";
import { DAO_DEPOSIT_DATA } from "../../../../src/dao.ts";
import {
  encodeReceiptData,
  type DepositCell,
  type ReceiptCell,
} from "../../../../src/logic.ts";
import {
  OwnerDataCodec,
  WithdrawalGroup,
  type DaoWithdrawalRequestCell,
} from "../../../../src/owned_owner.ts";
import { baseTip, hash } from "../../../transaction/base/support/sdk_core_support.ts";

export function depositCell(
  ...[byte, logic, dao, depositHeader, tipHeader, options]: [
    byte: string,
    logic: ccc.Script,
    dao: ccc.Script,
    depositHeader: ccc.ClientBlockHeader,
    tipHeader: ccc.ClientBlockHeader,
    options?: { isReady?: boolean },
  ]
): DepositCell {
  const cell = ccc.Cell.from({
    outPoint: { txHash: hash(byte), index: 0n },
    cellOutput: {
      capacity: ccc.fixedPointFrom(100082),
      lock: logic,
      type: dao,
    },
    outputData: DAO_DEPOSIT_DATA,
  });
  return {
    cell,
    header: depositHeader,
    claimEpoch: claimEpochAt(tipHeader, options?.isReady ?? false),
    ckbValue: cell.cellOutput.capacity,
    udtValue: ccc.fixedPointFrom(100000),
  };
}

/** A claim inside the wallet's selection window past the tip, or far beyond it. */
function claimEpochAt(tip: ccc.ClientBlockHeader, isReady: boolean): ccc.Epoch {
  return tip.epoch.add([isReady ? 1n : 100n, 0n, 1n]);
}

export function projectionReadyDeposit(
  udtValue: bigint,
  maturityUnix = 0n,
  options: { ckbValue?: bigint; id?: string; isReady?: boolean } = {},
): DepositCell {
  const cell = ccc.Cell.from({
    outPoint: { txHash: hash(options.id ?? "aa"), index: maturityUnix },
    cellOutput: {
      capacity: 0n,
      lock: ICKB_LOGIC,
      type: DAO,
    },
    outputData: DAO_DEPOSIT_DATA,
  });
  return {
    cell,
    header: baseTip,
    claimEpoch: new TestEpoch(
      claimEpochAt(baseTip, options.isReady ?? true),
      maturityUnix,
    ),
    ckbValue: options.ckbValue ?? udtValue,
    udtValue,
  };
}

export function receiptValue(
  ckbValue: bigint,
  udtValue: bigint,
  byte = "20",
): ReceiptCell {
  const cell = ccc.Cell.from({
    outPoint: { txHash: hash(byte), index: 0n },
    cellOutput: { capacity: ckbValue, lock: script("11"), type: ICKB_LOGIC },
    // A well-formed receipt the builders accept; the projection reads only the given values.
    outputData: encodeReceiptData({ depositQuantity: 1n, depositAmount: udtValue }),
  });
  return {
    cell,
    header: baseTip,
    ckbValue,
    udtValue,
  };
}

export function plainCapacityCell(
  capacity: bigint,
  lock = script("11"),
  byte = "10",
): ccc.Cell {
  return capacityCell(capacity, lock, byte);
}

export function nativeUdtCell(
  udtValue: bigint,
  options: {
    capacity?: bigint;
    lock?: ccc.Script;
    type?: ccc.Script;
    byte?: string;
  } = {},
): ccc.Cell {
  return ccc.Cell.from({
    outPoint: { txHash: hash(options.byte ?? "40"), index: 0n },
    cellOutput: {
      capacity: options.capacity ?? 0n,
      lock: options.lock ?? script("11"),
      type: options.type ?? ICKB_UDT,
    },
    outputData: ccc.numLeToBytes(udtValue, 16),
  });
}

export function receiptCell(
  byte: string,
  lock: ccc.Script,
  logic: ccc.Script,
  header: ccc.ClientBlockHeader,
): ReceiptCell {
  const cell = ccc.Cell.from({
    outPoint: { txHash: hash(byte), index: 0n },
    cellOutput: {
      capacity: ccc.fixedPointFrom(100082),
      lock,
      type: logic,
    },
    outputData: encodeReceiptData({
      depositQuantity: 1n,
      depositAmount: ccc.fixedPointFrom(100000),
    }),
  });
  return {
    cell,
    header,
    ckbValue: cell.cellOutput.capacity,
    udtValue: ccc.fixedPointFrom(100000),
  };
}

export function withdrawalValue(options: {
  ckbValue: bigint;
  udtValue?: bigint;
  isReady: boolean;
  maturityUnix?: bigint;
  byte?: string;
  /** The request's block header, `baseTip` by default. */
  requestHeader?: ccc.ClientBlockHeader;
}): WithdrawalGroup {
  return new ProjectionWithdrawalGroup(options);
}

export function readyWithdrawalGroup(options: {
  ownerLock: ccc.Script;
  depositHeader: ccc.ClientBlockHeader;
  withdrawalHeader: ccc.ClientBlockHeader;
  /** The request's transaction, `hash("75")` by default. */
  txHash?: ccc.Hex;
}): WithdrawalGroup {
  const txHash = options.txHash ?? hash("75");
  const ownedCell = ccc.Cell.from({
    outPoint: { txHash, index: 0n },
    cellOutput: {
      capacity: ccc.fixedPointFrom(100082),
      lock: OWNED_OWNER,
      type: DAO,
    },
    outputData: ccc.mol.Uint64LE.encode(options.depositHeader.number),
  });
  const owner = ccc.Cell.from({
    outPoint: { txHash, index: 1n },
    cellOutput: {
      capacity: ccc.fixedPointFrom(61),
      lock: options.ownerLock,
      type: OWNED_OWNER,
    },
    outputData: OwnerDataCodec.encode({ ownedDistance: -1n }),
  });
  return new WithdrawalGroup(
    {
      cell: ownedCell,
      depositHeader: options.depositHeader,
      requestHeader: options.withdrawalHeader,
      claimEpoch: ccc.Epoch.from([1n, 0n, 1n]),
      isReady: true,
      ckbValue: ownedCell.cellOutput.capacity,
    },
    owner,
  );
}

class ProjectionWithdrawalGroup extends WithdrawalGroup {
  private readonly projection: { ckbValue: bigint; udtValue: bigint };

  constructor(options: Parameters<typeof withdrawalValue>[0]) {
    const owned = {
      cell: ccc.Cell.from({
        outPoint: { txHash: hash(options.byte ?? "30"), index: 0n },
        cellOutput: {
          capacity: options.ckbValue,
          lock: OWNED_OWNER,
          type: DAO,
        },
        outputData: ccc.mol.Uint64LE.encode(baseTip.number),
      }),
      depositHeader: baseTip,
      requestHeader: options.requestHeader ?? baseTip,
      claimEpoch: new TestEpoch(baseTip.epoch, options.maturityUnix ?? 0n),
      isReady: options.isReady,
      ckbValue: options.ckbValue,
    } satisfies DaoWithdrawalRequestCell;
    super(
      owned,
      ccc.Cell.from({
        outPoint: { txHash: hash(options.byte ?? "30"), index: 1n },
        cellOutput: { capacity: 0n, lock: script("11"), type: OWNED_OWNER },
        outputData: OwnerDataCodec.encode({ ownedDistance: -1n }),
      }),
    );
    this.projection = {
      ckbValue: options.ckbValue,
      udtValue: options.udtValue ?? 0n,
    };
  }

  public override get ckbValue(): bigint {
    return this.projection.ckbValue;
  }

  public override get udtValue(): bigint {
    return this.projection.udtValue;
  }
}

/** An epoch whose date is dictated by the test, not by the tip. */
class TestEpoch extends ccc.Epoch {
  private readonly unix: bigint;

  constructor(epoch: ccc.Epoch, unix: bigint) {
    super(epoch.integer, epoch.numerator, epoch.denominator);
    this.unix = unix;
  }

  public override toUnix(): bigint {
    return this.unix;
  }
}

export const placeholderReceipt = receiptValue(0n, 0n, "21");
export const placeholderWithdrawal = withdrawalValue({
  ckbValue: 0n,
  isReady: true,
  byte: "31",
});
