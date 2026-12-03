import type { NavItemData } from "./nav-item";

/**
 * A finished drag in a nav tree: put the item `id` under `parentId` (`null` for the top level)
 * at `index`, counted among that parent's children with the item itself already taken out. The
 * nav only reports it; the caller owns the data and applies it (or `applyNavMove` does).
 */
export type NavMove = { id: string; parentId: string | null; index: number };

/** Where a drag is over a row: just above it, just below it, or (a node only) into it. */
export type NavDropPlace = "before" | "after" | "into";

type Found = { item: NavItemData; parentId: string | null; siblings: NavItemData[] };

/** Finds an item by `id` anywhere in the tree, with its parent's `id` and its sibling list. */
export function findNavItem(items: NavItemData[], id: string, parentId: string | null = null): Found | null {
    for (const item of items) {
        if (item.id === id) return { item, parentId, siblings: items };
        if (item.type === "node") {
            const found = findNavItem(item.children, id, item.id ?? null);
            if (found) return found;
        }
    }
    return null;
}

/** Whether `id` is `ancestorId` or anywhere under it, so a folder never goes inside itself. */
function isWithin(items: NavItemData[], id: string, ancestorId: string): boolean {
    if (id === ancestorId) return true;
    const ancestor = findNavItem(items, ancestorId)?.item;
    return ancestor?.type === "node" && findNavItem(ancestor.children, id) !== null;
}

/**
 * The move a drop makes: dragging `dragId` onto `targetId` at `place`, or to the end of the top
 * level when `targetId` is `null`. `null` when the drop isn't allowed (onto itself, or into its
 * own subtree).
 *
 * @example
 * ```ts
 * resolveNavDrop(items, 'gift-cards', 'folder-a', 'into') // { id: 'gift-cards', parentId: 'folder-a', index: 2 }
 * ```
 */
export function resolveNavDrop(items: NavItemData[], dragId: string, targetId: string | null, place: NavDropPlace): NavMove | null {
    const without = (list: NavItemData[]) => list.filter((item) => item.id !== dragId);
    if (targetId === null) return { id: dragId, parentId: null, index: without(items).length };

    const target = findNavItem(items, targetId);
    if (!target) return null;
    if (place === "into") {
        if (target.item.type !== "node" || isWithin(items, targetId, dragId)) return null;
        return { id: dragId, parentId: targetId, index: without(target.item.children).length };
    }
    if (targetId === dragId || (target.parentId !== null && isWithin(items, target.parentId, dragId))) return null;
    const index = without(target.siblings).findIndex((item) => item.id === targetId);
    return { id: dragId, parentId: target.parentId, index: place === "after" ? index + 1 : index };
}

/**
 * Applies a move to any flat list of `{ id, parent }` records kept in display order, the shape
 * most callers store a tree in. Returns a new list; order among siblings is list order.
 *
 * @example
 * ```ts
 * setEntries((entries) => applyNavMove(entries, move))
 * ```
 */
export function applyNavMove<T extends { id: string; parent: string | null }>(entries: T[], move: NavMove): T[] {
    const moving = entries.find((entry) => entry.id === move.id);
    if (!moving) return entries;
    const rest = entries.filter((entry) => entry.id !== move.id);
    const siblings = rest.filter((entry) => entry.parent === move.parentId);
    const moved = { ...moving, parent: move.parentId };
    // Insert before the sibling now at `index`, or after the last sibling (or at the end) if none
    const before = siblings[move.index];
    const at = before ? rest.indexOf(before) : siblings.length ? rest.indexOf(siblings[siblings.length - 1]!) + 1 : rest.length;
    return [...rest.slice(0, at), moved, ...rest.slice(at)];
}
