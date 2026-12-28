import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { AgentEnds } from "@herdr-ade/agent-kit";

type End = { readonly said: string };

const kept = () => {
  const touched: number[] = [];
  return { touched, ends: new AgentEnds<End>((seq) => touched.push(seq)) };
};

describe("the ends of sub-agents, told after the calls that started them", () => {
  it("are of the last call before each, the last told winning", () => {
    const { ends } = kept();
    ends.started("a", 1);
    assert.equal(ends.after("a", 1), undefined);
    ends.ended("a", 2, { said: "first" });
    ends.ended("a", 3, { said: "then" });
    ends.started("a", 5);
    ends.ended("a", 6, { said: "second" });
    assert.deepEqual([ends.after("a", 1)?.said, ends.after("a", 5)?.said], ["then", "second"]);
    assert.equal(ends.after("b", 1), undefined);
  });

  it("are the same whatever order they are told in, and have the call's turn drawn again", () => {
    const { ends, touched } = kept();
    ends.ended("a", 6, { said: "second" });
    assert.deepEqual(touched, []);
    ends.started("a", 1);
    assert.equal(ends.after("a", 1)?.said, "second");
    ends.started("a", 5);
    assert.deepEqual(touched, [1]);
    assert.equal(ends.after("a", 1), undefined);
    ends.ended("a", 2, { said: "first" });
    assert.deepEqual(touched, [1, 1]);
    assert.deepEqual([ends.after("a", 1)?.said, ends.after("a", 5)?.said], ["first", "second"]);
  });

  it("are forgotten once cleared", () => {
    const { ends } = kept();
    ends.started("a", 1);
    ends.ended("a", 2, { said: "x" });
    ends.clear();
    assert.equal(ends.after("a", 1), undefined);
  });
});
