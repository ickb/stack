import { ccc, mol } from "@ckb-ccc/core";
import { CheckedInt32LE } from "../utils/codec.ts";

const minInt32 = -(1n << 31n);
const maxInt32 = (1n << 31n) - 1n;

/**
 * Wire shape for a relative master pointer.
 */
export interface RelativeLike {
  /** Must be the 32-byte zero padding used by the standard encoding. */
  padding: ccc.BytesLike;
  /** Signed output-index distance from the current order to its master. */
  distance: ccc.NumLike;
}

const RelativeCodec = mol.struct({
  padding: mol.Byte32,
  distance: CheckedInt32LE,
});

/**
 * Relative pointer from an order output to its master output.
 */
export class Relative extends ccc.Entity.Base<RelativeLike, Relative>() {
  static {
    ccc.codec(RelativeCodec)(this);
  }

  /** Standard zero padding. */
  public readonly padding: ccc.Bytes;
  /** Signed output-index distance to the master output. */
  public readonly distance: ccc.Num;

  /** Creates a normalized relative pointer. */
  constructor(padding: ccc.Bytes, distance: ccc.Num) {
    super();
    this.padding = padding;
    this.distance = distance;
  }

  /** Normalizes a relative pointer wire object or existing entity into `Relative`. */
  public static override from(relative: RelativeLike): Relative {
    if (relative instanceof Relative) {
      return relative;
    }

    const { padding, distance } = relative;
    return new Relative(ccc.bytesFrom(padding), ccc.numFrom(distance));
  }

  /** Creates a relative pointer with standard zero padding. */
  public static create(distance: ccc.Num): Relative {
    return new Relative(Relative.padding(), distance);
  }

  /** Returns the standard 32-byte zero padding. */
  public static padding(): ccc.Bytes {
    return new Uint8Array(32);
  }

  /** Throws when padding is not the standard 32-byte zero value. */
  public validate(): void {
    if (this.padding.length !== 32 || this.padding.some((x) => x !== 0)) {
      throw new Error("Relative master invalid, non standard padding");
    }
    if (this.distance < minInt32 || this.distance > maxInt32) {
      throw new Error("Relative master distance exceeds Int32");
    }
  }
}
