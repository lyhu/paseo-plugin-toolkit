import { expect, it } from "vitest";
import { orderedHosts } from "./host-order";

it("keeps offline Hosts in saved order and appends newly connected Hosts", () => {
  const hosts = [{ id: "a" }, { id: "b" }, { id: "c" }];
  expect(orderedHosts(hosts)).toEqual(hosts);
  expect(orderedHosts(hosts, ["b", "removed", "b", "a"])).toEqual([hosts[1], hosts[0], hosts[2]]);
});
