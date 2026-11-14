import { ccc } from "@ckb-ccc/ccc";
import { ickb } from "@ickb/sdk";
import { chartAmountText, compactText, tickFormat } from "../shared/figures.ts";
import { CKB, clampShannons, type RootConfig } from "../shared/utils.ts";

export const chartWidth = 640;
export const chartHeight = 132;
export const padding = {
  top: 18,
  bottom: 34,
};
export const plotPadding = {
  left: 10,
  right: 34,
};

export function scaleX(value: number, min: number, max: number): number {
  return (
    plotPadding.left +
    ((value - min) * (chartWidth - plotPadding.left - plotPadding.right)) / (max - min)
  );
}

export function scaleY(value: number, min: number, max: number): number {
  return (
    chartHeight -
    padding.bottom -
    ((value - min) * (chartHeight - padding.top - padding.bottom)) / (max - min)
  );
}

interface IckbWorthSample {
  readonly date: Date;
  readonly value: number;
}

type IckbWorthSamples = [IckbWorthSample, IckbWorthSample, ...IckbWorthSample[]];

/**
 * The SDK's iCKB worth curve in the selected conversion direction.
 *
 * @remarks CKB-to-iCKB samples invert the iCKB worth so both directions share one curve.
 */
export function conversionWorthSamples(
  chain: RootConfig["chain"],
  isCkb2Udt: boolean,
): IckbWorthSamples {
  const [first, second, ...rest] = ickb.ickbWorthHistory(chain);
  const convert = ({ time, ckbPerIckb }: ickb.IckbWorthPoint): IckbWorthSample => ({
    date: time,
    value: isCkb2Udt ? 1 / ckbPerIckb : ckbPerIckb,
  });
  return [convert(first), convert(second), ...rest.map(convert)];
}

function valueGridMarks(
  minY: number,
  maxY: number,
  unit: string,
  amount: bigint,
): Array<{ readonly value: number; readonly label: string }> {
  const values = [minY, (minY + maxY) / 2, maxY];
  const format = tickFormat(amount, values);
  const marks = values.map((value) => ({
    value,
    label: `${format(value)} ${unit}`,
  }));

  return marks.filter(
    ({ label }, index) => marks.findIndex((mark) => mark.label === label) === index,
  );
}

interface RateChartViewParams {
  readonly chain: RootConfig["chain"];
  readonly isCkb2Udt: boolean;
  readonly amount: bigint;
}

export interface RateChartViewState {
  readonly sourceSymbol: "CKB" | "iCKB";
  readonly amountText: string;
  readonly title: string;
  readonly caption: string;
  readonly description: string;
  readonly tip: IckbWorthSample;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly gridMarks: ReturnType<typeof valueGridMarks>;
  readonly points: string;
}

const chainLabel: Record<RootConfig["chain"], string> = {
  mainnet: "Mainnet",
  testnet: "Testnet",
};

export function rateChartView({
  chain,
  isCkb2Udt,
  amount,
}: RateChartViewParams): RateChartViewState {
  const sourceSymbol = isCkb2Udt ? "CKB" : "iCKB";
  const targetSymbol = isCkb2Udt ? "iCKB" : "CKB";
  const chartAmount = clampShannons(ccc.numMax(amount, CKB));
  const amountText = chartAmountText(chartAmount);
  const samples = conversionWorthSamples(chain, isCkb2Udt);
  const xs = samples.map(({ date }) => date.getTime());
  const ys = samples.map(({ value }) => value);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const first = samples[0];
  const tip = samples.at(-1) ?? first;

  return {
    sourceSymbol,
    amountText,
    title: `${amountText} ${sourceSymbol} worth over time:`,
    caption: isCkb2Udt
      ? "iCKB earns Nervos DAO compensation, so 1 CKB buys a little less iCKB every day."
      : "iCKB earns Nervos DAO compensation, so 1 iCKB is worth a little more CKB every day.",
    description: `Protocol-derived ${chainLabel[chain]} curve from ${String(first.date.getUTCFullYear())} to ${String(tip.date.getUTCFullYear())}, showing ${amountText} ${sourceSymbol} changing from ${compactText(chartAmount, first.value)} ${targetSymbol} to ${compactText(chartAmount, tip.value)} ${targetSymbol}.`,
    tip,
    minX,
    maxX,
    minY,
    maxY,
    gridMarks: valueGridMarks(minY, maxY, targetSymbol, chartAmount),
    points: samples
      .map((sample) =>
        [
          String(scaleX(sample.date.getTime(), minX, maxX)),
          String(scaleY(sample.value, minY, maxY)),
        ].join(","),
      )
      .join(" "),
  };
}
