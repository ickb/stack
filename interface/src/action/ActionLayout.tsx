import { useId, type JSX, type ReactNode } from "react";
import { buttonClass } from "../shared/utils.ts";

/**
 * The button on top, Ready and Fee at the bottom, the status between them taking the height
 * left: a status of any length moves neither the button nor Ready and Fee.
 */
export function ActionLayout({
  action,
  disabled,
  isDone,
  onAction,
  message,
  fee,
  maturity,
}: Readonly<{
  action: string;
  disabled: boolean;
  isDone: boolean;
  onAction?: () => void;
  message: ReactNode;
  fee: string;
  maturity: string;
}>): JSX.Element {
  const messageId = useId();
  const hasMessage = message !== "";

  return (
    <span className="grid h-full w-full min-w-0 grid-rows-[auto_1fr_auto] items-center justify-items-center gap-y-1 sm:py-2">
      <Progress isDone={isDone}>
        <button
          className={`${buttonClass} px-2 sm:px-8`}
          onClick={onAction}
          disabled={disabled}
          aria-describedby={hasMessage ? messageId : undefined}
        >
          {action}
        </button>
      </Progress>
      <span
        id={messageId}
        aria-live="polite"
        className={`flex min-h-12 max-w-full items-center px-3 py-1.5 text-center text-sm leading-tight break-words text-ickb-muted ${hasMessage ? "" : "invisible"}`}
      >
        {/* One element, so the text and its link flow as one line in the centering flex box. */}
        <span>{hasMessage ? message : "Status"}</span>
      </span>
      <span className="grid w-full grid-cols-1 items-center justify-items-center gap-4.5 text-center min-[34rem]:grid-cols-2">
        <span className="max-w-full overflow-hidden text-ellipsis whitespace-nowrap">
          <span className="leading-relaxed font-bold tracking-wider">Ready:</span>{" "}
          <span title={maturity}>{maturity}</span>
        </span>
        <span className="max-w-full overflow-hidden text-ellipsis whitespace-nowrap">
          <span className="leading-relaxed font-bold tracking-wider">Fee:</span>{" "}
          <span title={fee}>{fee}</span>
        </span>
      </span>
    </span>
  );
}

function Progress({
  children,
  isDone,
}: Readonly<{
  children: React.ReactNode;
  isDone: boolean;
}>): JSX.Element {
  return (
    <span className="flex w-full flex-col">
      <span className="pb-1">{children}</span>
      <span
        className={`flex h-1.5 w-full flex-row overflow-hidden rounded-full bg-ickb-action/10 ${isDone ? "invisible" : ""}`}
      >
        {Array.from({ length: 21 }, (_, index) => (
          <span
            className="size-full animate-pulse bg-ickb-action/80 [animation-duration:6s] motion-reduce:animate-none"
            key={index}
            style={{ animationDelay: `${String((index - 20) * 0.15)}s` }}
          />
        ))}
      </span>
    </span>
  );
}
