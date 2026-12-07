import { describe, expect, it } from "vitest";
import { byNumber, parsePlayerList } from "./teams";

describe("parsePlayerList", () => {
  it("reads number, name and position in the usual ways", () => {
    const { players, skipped } = parsePlayerList("9 Ana Ruiz, Delantera\n10. Bea Soto\n#7 - Cris Paz (Medio)\n\n1) Dani Vega [Portero]");
    expect(skipped).toBe(0);
    expect(players.map((p) => [p.number, p.name, p.position])).toEqual([
      [9, "Ana Ruiz", "Delantera"],
      [10, "Bea Soto", ""],
      [7, "Cris Paz", "Medio"],
      [1, "Dani Vega", "Portero"],
    ]);
  });
  it("counts the lines it did not understand", () => {
    const r = parsePlayerList("Ana sin número\n5 \n12 Eli Mora");
    expect(r.players.map((p) => p.number)).toEqual([12]);
    expect(r.skipped).toBe(2);
  });
  it("cuts overlong positions and names to what the server accepts", () => {
    const r = parsePlayerList(`8 ${"x".repeat(100)}, ${"y".repeat(50)}`);
    expect(r.players[0]!.name.length).toBeLessThanOrEqual(80);
    expect(r.players[0]!.position.length).toBe(20);
  });
});

describe("byNumber", () => {
  it("sorts without changing the original", () => {
    const list = [{ number: 9 }, { number: 1 }, { number: 5 }];
    expect(byNumber(list).map((p) => p.number)).toEqual([1, 5, 9]);
    expect(list[0]!.number).toBe(9);
  });
});
