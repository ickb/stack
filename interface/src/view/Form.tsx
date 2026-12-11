import { ccc } from "@ckb-ccc/ccc";
import type { ickb } from "@ickb/sdk";
import type { JSX } from "react";
import { figureText, groupDigits, twoDecimals } from "../shared/figures.ts";
import {
  CKB,
  parseAmountInput,
  sanitizeAmountText,
  type RootConfig,
} from "../shared/utils.ts";
import {
  amountQuoteText,
  caretAfter,
  conversionQuote,
  formAssets,
  type AssetDisplay,
} from "./formState.ts";

const amountErrorId = "conversion-amount-error";

/**
 * Phone balance columns are a third of the card: 87px on a 360px screen, whose high-DPI
 * root font is 18px (index.css). In bold Noto Sans at that size, "99,999.99" is 82px once
 * the figure drops the form's wide tracking, while "999,999.99" is 93px, so phones compact
 * from a hundred thousand. A 320px screen still overflows by 3px.
 */
const PHONE_COMPACT_FROM = 100_000n;

/**
 * From sm, a figure and its word split at the column's centre, the figure ending there and
 * the word starting there, so the figures stacked in a column line up whatever their word
 * or unit. Each half is at least its content, so a figure wider than its half pushes the
 * split right rather than being clipped.
 */
const figureWordClass =
  "sm:grid sm:w-full sm:grid-cols-[1fr_1fr] sm:items-baseline sm:gap-x-1 sm:justify-self-stretch";

export default function Form({
  isCkb2Udt,
  setIsCkb2Udt,
  text,
  setText,
  exchangeRatio,
  isFrozen,
  state,
  chain,
}: Readonly<{
  isCkb2Udt: boolean;
  setIsCkb2Udt: (value: boolean) => void;
  text: string;
  setText: (value: string) => void;
  exchangeRatio?: ickb.ExchangeRatio;
  isFrozen: boolean;
  state?: ickb.State;
  chain: RootConfig["chain"];
}>): JSX.Element {
  const amountInput = parseAmountInput(text);
  const hasAmountError = amountInput.status === "invalid";
  const amountQuote = amountQuoteText(isCkb2Udt, amountInput, exchangeRatio);

  const [a, b] = formAssets(state, isCkb2Udt);
  // While the amount box shows its "0" placeholder the quote row shows its own, at the same
  // tint, so the empty form reads as two placeholders rather than two stacked zeros.
  const isPlaceholder = text === "" && !hasAmountError;
  const quoteLine = isPlaceholder ? "0" : amountQuote;
  // The rate for one unit sits beside the direction switch, where the conversion happens.
  // Both figures carry two decimals, so the two sides of the switch are the same length.
  const unitAmount =
    exchangeRatio === undefined
      ? undefined
      : conversionQuote(isCkb2Udt, CKB, exchangeRatio);
  const unitRate =
    unitAmount === undefined ? "..." : `${twoDecimals(unitAmount)} ${b.name}`;

  return (
    <div className="grid w-full min-w-0 grid-cols-3 grid-rows-[1.75rem_3rem_2.75rem_minmax(3.5rem,auto)_1.75rem] items-center justify-items-center gap-y-1.5 overflow-hidden leading-relaxed font-bold tracking-wider uppercase sm:gap-y-2">
      {availableDisplay(a)}
      {/* The name stays centred in its column; its control, "max", or "faucet" under CKB
          on testnet while there is no CKB to convert, sits just under it. From sm the name
          and both balances share a baseline: centred, the small figures sat 3px above the
          name's. A phone stacks figure over word, so it keeps them centred. */}
      <span className="relative text-2xl text-ickb-text normal-case sm:self-baseline">
        {a.name}
        {a.name === "CKB" && (a.max ?? 0n) === 0n
          ? faucetLink(chain)
          : maxButton(a, setText, isFrozen)}
      </span>
      {lockedBalanceDisplay(a)}
      <input
        placeholder="0"
        disabled={isFrozen}
        autoFocus={true}
        value={groupDigits(text)}
        // The box shows the digits grouped; only what sanitizeAmountText keeps reaches the
        // raw text, the grouping commas never. A character appearing or vanishing mid-string
        // would throw the caret to the end, so once the synchronous re-render has set the
        // grouped value, the caret goes back after as many kept characters as it followed:
        // a dropped letter leaves it where it was. A microtask runs before paint.
        onChange={(event) => {
          const { target } = event;
          const { value, selectionStart } = target;
          const count = sanitizeAmountText(
            value.slice(0, selectionStart ?? value.length),
          ).length;
          setText(sanitizeAmountText(value));
          queueMicrotask(() => {
            const position = caretAfter(target.value, count);
            target.setSelectionRange(position, position);
          });
        }}
        autoComplete="off"
        inputMode="decimal"
        type="text"
        aria-invalid={hasAmountError}
        aria-describedby={hasAmountError ? amountErrorId : undefined}
        className="col-span-3 w-full rounded border-0 bg-transparent text-center text-3xl text-ickb-action outline-none placeholder:text-ickb-action/35 focus:text-ickb-action disabled:cursor-default"
        aria-label="Amount to convert"
      />
      {/* The whole rate row is the direction switch: the unit rate takes the balance
          columns, each figure under the balance above it, the arrows take the middle column,
          and the row is outlined in the section-divider line, a full-width target on a phone,
          inset 4px a side so the section's clipping edge never crops the outline or the focus ring.
          The inset and the 1px border would put the outer columns' centres 5px inside the
          balances' centres, so the outer tracks are a third of the form's width less those
          5px, and each rate figure ends where the balance figure above it ends. */}
      <button
        // The main button's look (buttonClass in shared/utils.ts) written out, since its own
        // utilities would win over a smaller height, no side padding, and the asset names' case.
        className="col-span-3 grid h-11 w-[calc(100%-0.5rem)] cursor-pointer grid-cols-[calc((100%+0.5rem+2px)/3-0.5rem-2px)_1fr_calc((100%+0.5rem+2px)/3-0.5rem-2px)] items-center justify-items-center rounded border border-ickb-border/70 text-sm leading-relaxed font-bold tracking-normal text-ickb-action normal-case transition-colors duration-150 hover:bg-ickb-action/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ickb-action active:bg-ickb-action/15 disabled:cursor-default disabled:opacity-50 sm:tracking-wider"
        disabled={isFrozen}
        onClick={() => {
          setIsCkb2Udt(!isCkb2Udt);
        }}
        aria-label="Switch conversion direction"
        title="Switch conversion direction"
      >
        <span className={figureWordClass}>
          <span className="sm:justify-self-end">1.00</span>{" "}
          <span className="sm:justify-self-start">{a.name}</span>
        </span>
        {/* Measured against the amount's "0" in the same font: the glyph's ink sits 3px
            low and its shafts are 3px to the digit's 4.5px, so it is nudged and stroked. */}
        <span
          aria-hidden="true"
          className="-translate-y-[3px] text-3xl leading-none font-bold [-webkit-text-stroke:1.5px_currentColor]"
        >
          ⇅
        </span>
        <span className={figureWordClass} title={unitRate}>
          <span className="sm:justify-self-end">
            {unitAmount === undefined ? "..." : twoDecimals(unitAmount)}
          </span>{" "}
          <span className="sm:justify-self-start">{b.name}</span>
        </span>
      </button>
      <span
        id={hasAmountError ? amountErrorId : undefined}
        role={hasAmountError ? "alert" : undefined}
        className={`col-span-3 max-w-full text-center normal-case ${isPlaceholder ? "text-ickb-text/35" : "text-ickb-text"} ${hasAmountError ? "w-full px-2 text-base leading-tight break-words whitespace-normal" : "overflow-hidden text-2xl text-ellipsis whitespace-nowrap sm:text-3xl"}`}
      >
        {quoteLine}
      </span>
      {availableDisplay(b)}
      <span className="relative text-2xl whitespace-nowrap text-ickb-text normal-case sm:self-baseline">
        {b.name}
        {b.name === "CKB" ? faucetLink(chain) : undefined}
      </span>
      {lockedBalanceDisplay(b)}
    </div>
  );
}

function availableDisplay({ name, balance }: AssetDisplay): JSX.Element {
  if (balance === undefined) {
    return <span aria-hidden="true" />;
  }

  return (
    <span
      className="whitespace-nowrap text-ickb-text sm:self-baseline sm:justify-self-stretch"
      aria-label={`${name} in wallet: ${ccc.fixedPointToString(balance.available)}`}
    >
      {display(balance.available, "in wallet", false)}
    </span>
  );
}

/** The small accent control under an asset's name, centred, in the label style. */
const underNameClass =
  "absolute top-full left-1/2 -translate-x-1/2 -translate-y-1 cursor-pointer rounded text-xs leading-none font-medium tracking-normal text-ickb-action normal-case hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ickb-action";

/** Testnet CKB comes from the faucet, so the link sits under "CKB" wherever it is. */
function faucetLink(chain: RootConfig["chain"]): JSX.Element | undefined {
  if (chain !== "testnet") {
    return undefined;
  }

  return (
    <a
      href="https://faucet.nervos.org/"
      target="_blank"
      rel="noopener noreferrer"
      className={underNameClass}
      aria-label="Open testnet faucet"
    >
      faucet
    </a>
  );
}

/**
 * The Max control beside the source asset's name: sets the SDK's own bound for it, native
 * plus collectable, and for CKB less the cells and fee of an order-only conversion.
 */
function maxButton(
  asset: AssetDisplay,
  setText: (value: string) => void,
  isFrozen: boolean,
): JSX.Element | undefined {
  // A zero bound would only set "0", so neither asset shows Max then.
  const max = asset.max ?? 0n;
  if (max === 0n) {
    return undefined;
  }

  return (
    <button
      className={`${underNameClass} disabled:cursor-default disabled:opacity-50`}
      disabled={isFrozen}
      onClick={() => {
        setText(ccc.fixedPointToString(max));
      }}
      aria-label={`Use maximum ${asset.name}: ${ccc.fixedPointToString(max)}`}
    >
      MAX
    </button>
  );
}

function lockedBalanceDisplay({ name, balance }: AssetDisplay): JSX.Element {
  if (balance === undefined) {
    return <span aria-hidden="true" />;
  }

  return (
    <span
      className="whitespace-nowrap text-ickb-muted sm:self-baseline sm:justify-self-stretch"
      aria-label={`${name} ${balance.status}: ${ccc.fixedPointToString(balance.locked)}`}
    >
      {display(
        balance.locked,
        balance.status,
        balance.status === "converting" && balance.locked > 0n,
      )}
    </span>
  );
}

/**
 * A figure and the word that says what it is; a converting figure pulses. On a phone the
 * word sits under the figure, since a phone column cannot hold both side by side.
 */
function display(shannons: bigint, label: string, isConverting: boolean): JSX.Element {
  return (
    <span
      className={`flex flex-col items-center leading-none sm:leading-relaxed ${figureWordClass} ${isConverting ? "cursor-wait" : ""}`}
    >
      <span
        className={`sm:justify-self-end ${isConverting ? "animate-pulse motion-reduce:animate-none" : ""}`}
      >
        <span className="tracking-normal sm:hidden">
          {figureText(shannons, PHONE_COMPACT_FROM)}
        </span>
        <span className="hidden sm:block">{figureText(shannons)}</span>
      </span>
      <span className="text-[10px] font-medium tracking-normal normal-case opacity-80 sm:justify-self-start sm:text-xs">
        {label}
      </span>
    </span>
  );
}
