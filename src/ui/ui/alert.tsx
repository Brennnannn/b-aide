import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import { twMerge } from "tailwind-merge";

export type AlertTone = "warning" | "error" | "info";

const tones: Record<AlertTone, { box: string; icon: string; Icon: typeof Info }> = {
    warning: { box: "border-warning/50 bg-warning/10", icon: "text-warning", Icon: TriangleAlert },
    error: { box: "border-error/50 bg-error/10", icon: "text-error", Icon: CircleAlert },
    info: { box: "border-trim bg-hover-1", icon: "text-text-muted", Icon: Info },
};

type AlertProps = {
    tone?: AlertTone;
    children: React.ReactNode;
    className?: string;
};

/**
 * A boxed message with an icon in the tone's colour: something the reader should know before acting.
 * It informs; it doesn't block anything itself.
 *
 * @example
 * ```tsx
 * <Alert>Untried since the last change.</Alert>
 * <Alert tone="error">The check fails on the current code.</Alert>
 * ```
 */
export function Alert({ tone = "warning", children, className }: AlertProps) {
    const { box, icon, Icon } = tones[tone];
    return (
        <div role="alert" className={twMerge("flex flex-row items-start gap-2 rounded-md border p-3 text-sm", box, className)}>
            <Icon className={twMerge("mt-0.5 h-4 w-4 shrink-0", icon)} aria-hidden />
            <div className="min-w-0">{children}</div>
        </div>
    );
}
