import * as vscode from 'vscode';
import { listNotes, type NoteInfo } from './noteFiles';

export interface GroupNode { kind: 'group'; key: string; label: string; notes: NoteNode[] }
export interface NoteNode { kind: 'note'; info: NoteInfo; group: GroupNode }
export type Node = GroupNode | NoteNode;

export class NotesTree implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private groups: GroupNode[] | undefined;

  refresh(): void {
    this.groups = undefined;
    this.changed.fire();
  }

  getChildren(node?: Node): Node[] {
    if (!node) return (this.groups ??= this.load());
    return node.kind === 'group' ? node.notes : [];
  }

  getParent(node: Node): Node | undefined {
    return node.kind === 'note' ? node.group : undefined;
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.kind === 'group') {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Expanded);
      item.id = `group:${node.key}`;
      item.iconPath = new vscode.ThemeIcon('notebook');
      item.contextValue = 'group';
      return item;
    }
    const { info } = node;
    const item = new vscode.TreeItem(info.title);
    item.id = info.path;
    item.description = age(info.mtime);
    item.tooltip = vscode.workspace.asRelativePath(info.path);
    item.contextValue = info.cell ? 'noteLinked' : 'note';
    item.iconPath = new vscode.ThemeIcon(info.cell ? 'link' : 'note');
    item.command = { command: 'jupyterNotes.openNote', title: 'Open Note', arguments: [info.path] };
    return item;
  }

  find(path: string): NoteNode | undefined {
    for (const group of this.getChildren() as GroupNode[]) {
      const note = group.notes.find((n) => n.info.path === path);
      if (note) return note;
    }
    return undefined;
  }

  notes(): NoteInfo[] {
    return (this.getChildren() as GroupNode[]).flatMap((g) => g.notes.map((n) => n.info));
  }

  private load(): GroupNode[] {
    const folders = vscode.workspace.workspaceFolders?.filter((f) => f.uri.scheme === 'file') ?? [];
    const groups = new Map<string, GroupNode>();
    for (const folder of folders) {
      for (const info of listNotes(folder.uri.fsPath)) {
        const key = `${folder.uri.fsPath}|${info.notebook ?? ''}`;
        let group = groups.get(key);
        if (!group) {
          const name = info.notebook ?? 'No notebook';
          group = { kind: 'group', key, label: folders.length > 1 ? `${name} (${folder.name})` : name, notes: [] };
          groups.set(key, group);
        }
        group.notes.push({ kind: 'note', info, group });
      }
    }
    // Notes without a notebook go last.
    const last = (g: GroupNode) => (g.key.endsWith('|') ? 1 : 0);
    return [...groups.values()].sort((a, b) => last(a) - last(b) || a.label.localeCompare(b.label));
  }
}

function age(mtime: number): string {
  const minutes = Math.floor((Date.now() - mtime) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / (60 * 24))}d`;
}
