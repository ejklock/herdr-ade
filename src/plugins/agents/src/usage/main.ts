// A block that draws nothing and is always shown, so its timer runs while the window does: every two seconds it looks at
// which chats are on screen, and the publisher keeps one watch of each, which computes the usage of the chat's terminal on
// this side and publishes it, with the others', under one shared key every mod can read.
import { View, div } from "gpui-kit";
import type { AsyncContext, Element } from "gpui-kit";
import { CHAT_PANES_SHARED, localMachines } from "@herdr-ade/kernel";
import {
  appHome,
  exec,
  focused,
  hc,
  panes,
  readTextFile,
  setShared,
  shared,
  terminals,
  window,
  writeTextFile,
} from "herdr";
import { usageWatcherOf } from "#adapters/registry.ts";
import { createHelperRunners } from "#helper/runner.ts";
import { UsagePublisher } from "#reader/read.ts";
import { chatUsage } from "./shown-chats.ts";

/** How often the chats on screen are looked at, which starts the watch of one that came and ends that of one that left. */
const LOOK_EVERY_MS = 2000;

export default class UsageReader extends View {
  private publisher: UsagePublisher | undefined;
  /** The machines that run on this computer; undefined until they were listed. */
  private local: ReadonlySet<string> | undefined;
  private listing = false;

  override init(_props: unknown, cx: AsyncContext): void {
    const clock = { now: () => Date.now(), sleep: (milliseconds: number) => cx.sleep(milliseconds) };
    const runners = createHelperRunners({ exec, hc, appHome, readTextFile });
    const host = { appHome, readTextFile, writeTextFile };
    const startWatch = usageWatcherOf({ runners, clock, hc, exec, host });
    const publisher = new UsagePublisher({ shared, setShared, startWatch });
    this.publisher = publisher;
    cx.timer.every(LOOK_EVERY_MS, () => {
      if (this.local === undefined && !this.listing) cx.spawn(() => this.listMachines());
      publisher.reconcile(chatUsage(this.look()));
    });
  }

  /** Lists the machines that run on this computer; a listing that fails is asked again at the next look. */
  private async listMachines(): Promise<void> {
    this.listing = true;
    try {
      const { code, stdout } = await hc(["machine", "ls", "--json"]);
      if (code === 0) this.local = localMachines(stdout);
    } catch {
      // A listing that cannot be run is one that failed.
    } finally {
      this.listing = false;
    }
  }

  /** What tells which chats are on screen. A window nobody sees shows none, so nothing runs for it. */
  private look(): Parameters<typeof chatUsage>[0] {
    return {
      chatPanes: shared(CHAT_PANES_SHARED),
      panes: panes(),
      tab: window()?.visible === true ? focused()?.tab : undefined,
      terminals: terminals().map((row) => ({ address: row.address, program: row["program"] })),
      local: this.local,
    };
  }

  render(): Element {
    return div().id("usage-reader").size_full();
  }

  /**
   * Ends every watch. Herdr may not call this for a tab-bar block; the watches then end at their next sleep, which
   * throws once the block's build is closed or reloaded.
   */
  override close(): void {
    this.publisher?.close();
  }
}
