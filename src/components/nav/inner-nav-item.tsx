import { cloneElement, isValidElement, ReactElement, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import type { NavItemData } from "@ui";
import { useRailView } from "./rail-view-context";
import { useNavDrag } from "./nav-drag";

const rowClassName =
    "group flex flex-row items-center cursor-pointer hover:bg-hover-2 px-6 py-4 border-b border-trim";

/** How long a drag rests over a closed node before it opens, so you can drop deeper. */
const OPEN_ON_HOVER_MS = 600;

/**
 * Renders a clickable navigation item as a plain `<li>` row — no table semantics, so it
 * nests freely inside a recursive tree (`InnerNav`) or a flat dropdown list alike.
 * Navigates for `link` items, fires `onClick` for `action` items, and toggles an inline
 * nested sub-list for `node` items — the icon slot always shows a chevron for `node`
 * regardless of a caller-supplied icon, since it doubles as the expand/collapse indicator.
 * `active` highlights the row; `rename` turns its label into an input while editing; `remove`
 * shows an X on hover that asks before deleting (`window.confirm`, Electron's own message box). Inside a
 * nav given `onMove`, a row with an `id` drags, and shows a line where it would drop (a ring for
 * into a node); a closed node opens when a drag rests on it.
 *
 * @param {NavItemData} item - The nav item to render
 *
 * @example
 * ```tsx
 * <InnerNavItem item={navLink({ link: "/data/users", label: "Users", icon: <Users /> })} />
 * ```
 */
export function InnerNavItem({ item }: { item: NavItemData }) {
    const isRail = useRailView();
    const drag = useNavDrag();
    const [showChildren, setShowChildren] = useState(
        item.type === "node" ? (item.defaultOpen ?? false) : false,
    );

    const over = drag?.over && item.id !== undefined && drag.over.id === item.id ? drag.over.place : null;
    const editing = item.rename?.editing ?? false;

    // A child being renamed (a folder just made inside this one) opens it, so the input shows
    const childEditing = item.type === "node" && hasEditing(item.children);
    useEffect(() => {
        if (childEditing) setShowChildren(true);
    }, [childEditing]);

    useEffect(() => {
        if (over !== "into" || showChildren) return;
        const timer = setTimeout(() => setShowChildren(true), OPEN_ON_HOVER_MS);
        return () => clearTimeout(timer);
    }, [over, showChildren]);

    const icon =
        item.type === "node" ? (
            showChildren ? (
                <ChevronDown className="h-4 w-4" />
            ) : (
                <ChevronRight className="h-4 w-4" />
            )
        ) : isValidElement(item.icon) ? ( //Inject styling into icon
            cloneElement(item.icon as ReactElement<{ className?: string }>, {
                className: "h-4 w-4",
            })
        ) : (
            item.icon
        );

    const content = (
        <>
            <div
                className="h-4 w-4 shrink-0"
                title={
                    item.type === "node"
                        ? item.label
                        : `Navigate to ${item.label}`
                }
            >
                {icon}
            </div>
            {/* A node's own icon (a folder) sits after its chevron */}
            {!isRail && item.type === "node" && isValidElement(item.icon) &&
                cloneElement(item.icon as ReactElement<{ className?: string }>, { className: "ml-1 h-4 w-4 shrink-0 text-text-muted" })}
            {!isRail && (editing ? (
                <RenameInput label={item.label} onDone={item.rename!.onRename} />
            ) : (
                <div
                    className="ml-2 min-w-0 truncate"
                    title={item.label}
                    onDoubleClick={item.rename ? (e) => { e.preventDefault(); e.stopPropagation(); item.rename!.onEdit(); } : undefined}
                >
                    {item.label}
                </div>
            ))}
            {!isRail && item.trailing && !editing && (
                <div className={`ml-auto min-w-0 max-w-[55%] shrink pl-2 ${item.remove ? "group-hover:hidden" : ""}`}>{item.trailing}</div>
            )}
            {!isRail && item.remove && !editing && (
                <button
                    type="button"
                    title={`Delete ${item.label}`}
                    aria-label={`Delete ${item.label}`}
                    onClick={(e) => {
                        // Inside a link or a node's toggle: don't navigate or toggle too
                        e.preventDefault();
                        e.stopPropagation();
                        if (window.confirm(item.remove!.confirm)) item.remove!.onRemove();
                    }}
                    onKeyDown={(e) => e.stopPropagation()}
                    className="ml-auto -mr-2 shrink-0 rounded p-0.5 text-text-muted opacity-0 hover:bg-hover-1 hover:text-text focus-visible:opacity-100 group-hover:opacity-100 cursor-pointer"
                >
                    <X className="h-4 w-4" />
                </button>
            )}
        </>
    );

    // Drop marks: a line above or below the row, or a ring for into a node
    const dropClass =
        over === "before" ? " shadow-[inset_0_2px_0_var(--color-primary)]"
        : over === "after" ? " shadow-[inset_0_-2px_0_var(--color-primary)]"
        : over === "into" ? " ring-2 ring-inset ring-primary"
        : "";
    const stateClass =
        (item.active ? " bg-hover-1" : "") +
        (drag?.dragging && drag.dragging === item.id ? " opacity-50" : "") +
        dropClass;
    const dragProps = drag?.rowProps(item) ?? {};

    return (
        <li className="list-none">
            {item.type === "link" && (
                <LinkResolver link={item.link} className={stateClass} rowProps={dragProps}>{content}</LinkResolver>
            )}
            {item.type === "action" && (
                <button
                    type="button"
                    onClick={item.onClick}
                    className={rowClassName + " w-full text-left" + stateClass}
                    {...dragProps}
                >
                    {content}
                </button>
            )}
            {item.type === "node" && (
                <>
                    {/* A div, not a button, so the rename input can live inside it */}
                    <div
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                            if (editing) return;
                            setShowChildren((prev) => !prev);
                            item.onClick?.();
                        }}
                        onKeyDown={(e) => {
                            if (editing || (e.key !== "Enter" && e.key !== " ")) return;
                            e.preventDefault();
                            setShowChildren((prev) => !prev);
                            item.onClick?.();
                        }}
                        className={rowClassName + " w-full text-left" + stateClass}
                        {...dragProps}
                    >
                        {content}
                    </div>
                    {showChildren && (
                        <ul className="ml-4 list-none border-l border-trim">
                            {item.children.map((child) => (
                                <InnerNavItem
                                    key={child.id ?? (child.type === "link" ? child.link : child.label)}
                                    item={child}
                                />
                            ))}
                        </ul>
                    )}
                </>
            )}
        </li>
    );
}

function hasEditing(items: NavItemData[]): boolean {
    return items.some((child) => child.rename?.editing || (child.type === "node" && hasEditing(child.children)));
}

/** The label as an input while renaming: Enter or leaving saves, Escape cancels. */
function RenameInput({ label, onDone }: { label: string; onDone: (label: string | null) => void }) {
    const [value, setValue] = useState(label);
    // Escape unmounts the input, which blurs it: only the first of the two counts
    const finished = useRef(false);
    const finish = (result: string | null) => {
        if (finished.current) return;
        finished.current = true;
        onDone(result);
    };
    return (
        <input
            autoFocus
            value={value}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setValue(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") finish(value.trim() || label);
                if (e.key === "Escape") finish(null);
            }}
            onBlur={() => finish(value.trim() || label)}
            className="ml-2 min-w-0 flex-1 rounded border border-primary bg-background px-1 text-sm focus:outline-none"
        />
    );
}

type LinkResolverProps = {
    link: string;
    className?: string;
    rowProps?: React.HTMLAttributes<HTMLElement> & { draggable?: boolean };
    children: React.ReactNode;
};

function LinkResolver({ link, className = "", rowProps, children }: LinkResolverProps) {
    // External links open in a new tab; everything else is an in-app route
    if (link.includes("http"))
        return (
            <a
                href={link}
                target="_blank"
                rel="noopener noreferrer"
                className={rowClassName + className}
                {...rowProps}
            >
                {children}
            </a>
        );
    else
        return (
            <Link to={link} className={rowClassName + className} {...rowProps}>
                {children}
            </Link>
        );
}
