import { ccc, mol } from "@ckb-ccc/core";
import { CheckedUint64LE } from "../utils/codec.ts";
import { compareBigInt, type ExchangeRatio } from "../utils/utils.ts";

const maxUint64 = (1n << 64n) - 1n;

const RatioCodec = mol.struct({
  ckbScale: CheckedUint64LE,
  udtScale: CheckedUint64LE,
});

/**
 * Serialized exchange ratio used by order info.
 *
 * @remarks
 * A ratio is either empty (`0, 0`) or populated with both scales greater than
 * zero. Mixed empty/populated values are invalid.
 */
export class Ratio extends ccc.Entity.Base<ExchangeRatio, Ratio>() {
  static {
    ccc.codec(RatioCodec)(this);
  }

  /** CKB-side scale. */
  public readonly ckbScale: ccc.Num;
  /** UDT-side scale. */
  public readonly udtScale: ccc.Num;

  /** Creates a ratio from raw scales. */
  constructor(ckbScale: ccc.Num, udtScale: ccc.Num) {
    super();
    this.ckbScale = ckbScale;
    this.udtScale = udtScale;
  }

  /** Normalizes an exchange ratio wire object or existing entity into `Ratio`. */
  public static override from(ratio: ExchangeRatio): Ratio {
    if (ratio instanceof Ratio) {
      return ratio;
    }

    const { ckbScale, udtScale } = ratio;
    return new Ratio(ckbScale, udtScale);
  }

  /** Throws when the ratio is neither empty nor fully populated. */
  public validate(): void {
    if (
      this.ckbScale < 0n ||
      this.ckbScale > maxUint64 ||
      this.udtScale < 0n ||
      this.udtScale > maxUint64
    ) {
      throw new Error("Ratio scale exceeds Uint64");
    }
    if (!this.isEmpty() && !this.isPopulated()) {
      throw new Error("Ratio invalid: not empty, not populated");
    }
  }

  /** Returns true for the sentinel empty ratio. */
  public isEmpty(): boolean {
    return this.ckbScale === 0n && this.udtScale === 0n;
  }

  /** Returns true when both scales are positive. */
  public isPopulated(): boolean {
    return this.ckbScale > 0n && this.udtScale > 0n;
  }

  /** Creates the sentinel empty ratio. */
  public static empty(): Ratio {
    return new Ratio(0n, 0n);
  }

  /** Compares two populated ratios by effective CKB-to-UDT price. */
  public compare(other: ExchangeRatio): number {
    return compareBigInt(this.ckbScale * other.udtScale, other.ckbScale * this.udtScale);
  }
}
