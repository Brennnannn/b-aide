type NavItemBase = {
    label: string;
    icon?: React.ReactNode;
    /**
     * Stable identity, unique across the whole tree. Only items with an `id` can be dragged or
     * dropped onto, and only in a nav given `onMove` (see `NavMove`); without either, nothing drags.
     */
    id?: string;
    /** Shown at the row's right, after the label (a root's pill). */
    trailing?: React.ReactNode;
    /** Highlighted as the current item (the open page, the selected folder). */
    active?: boolean;
    /**
     * Renaming in place. While `editing` is true the label is an input: Enter or leaving it calls
     * `onRename(label)`, Escape calls `onRename(null)`. Double-clicking the label calls `onEdit`,
     * so the caller decides when editing starts.
     */
    rename?: { editing: boolean; onEdit: () => void; onRename: (label: string | null) => void };
    /**
     * Deleting from the nav. When set, hovering the row shows an X at its right; pressing it asks
     * `confirm` with `window.confirm` (a native message box in Electron), and OK calls `onRemove`.
     * Leave it off for items that can't go.
     */
    remove?: { confirm: string; onRemove: () => void };
};

type NavItemLink = NavItemBase & { link: string; type: "link" };
type NavItemAction = NavItemBase & { onClick: () => void; type: "action" };
/** `onClick` fires alongside the expand toggle (selecting a folder, say). */
type NavItemNode = NavItemBase & { children: NavItemData[]; defaultOpen?: boolean; onClick?: () => void; type: "node" };

/**
 * Data shape for a navigation entry. `link` navigates, `action` fires a callback, `node`
 * holds nested `children` — each consumer (`InnerNavItem`, `OuterNavItem`, ...) decides how
 * to render a `node` itself (nested list, dropdown, etc.), since that varies by nav shell.
 * Build items with `navLink`/`navAction`/`navNode` rather than object literals.
 */
export type NavItemData = NavItemLink | NavItemAction | NavItemNode;

/**
 * @example
 * navLink({ link: "/projects", label: "Projects", icon: <Users /> })
 */
export function navLink(item: Omit<NavItemLink, "type">): NavItemData {
    return { ...item, type: "link" };
}

/**
 * @example
 * navAction({ onClick: () => setOpen(false), label: "Sign Out", icon: <LogOut /> })
 */
export function navAction(item: Omit<NavItemAction, "type">): NavItemData {
    return { ...item, type: "action" };
}

/**
 * @param {boolean} [item.defaultOpen] - Whether the node's children start expanded — set this
 * when the caller already knows the node is active (e.g. one of its children matches the
 * current route), since consumers seed their expand state from it rather than guessing.
 * @example
 * navNode({ label: "Data", children: [navLink({ link: "/admin/data/tags", label: "Tags" })] })
 */
export function navNode(item: Omit<NavItemNode, "type">): NavItemData {
    return { ...item, type: "node" };
}
