import { describe, expect, it } from "vitest";
import {
  isSafeAssistantHref,
  parseAssistantBlocks,
  parseAssistantInline,
} from "./assistantMarkdown";

describe("parseAssistantBlocks", () => {
  it("parses ATX headings and caps levels to 1..3", () => {
    const blocks = parseAssistantBlocks("# H1\n## H2\n### H3\n#### H4\n###### H6");
    expect(blocks.map((b) => (b.type === "heading" ? [b.level, b.text] : b))).toEqual([
      [1, "H1"],
      [2, "H2"],
      [3, "H3"],
      [3, "H4"],
      [3, "H6"],
    ]);
  });

  it("groups consecutive non-blank lines into paragraphs and splits on blank lines", () => {
    const blocks = parseAssistantBlocks("First line\nsecond line\n\nSecond paragraph");
    expect(blocks).toEqual([
      { type: "paragraph", text: "First line\nsecond line" },
      { type: "paragraph", text: "Second paragraph" },
    ]);
  });

  it("parses unordered bullet lists with -, * and • markers", () => {
    const blocks = parseAssistantBlocks("- alpha\n* beta\n• gamma\n\nDone");
    expect(blocks[0]).toEqual({ type: "list", ordered: false, items: ["alpha", "beta", "gamma"] });
    expect(blocks[1]).toEqual({ type: "paragraph", text: "Done" });
  });

  it("parses numbered lists into ordered items", () => {
    const blocks = parseAssistantBlocks("1. First step\n2. Second step\n3) Third step");
    expect(blocks).toEqual([
      { type: "list", ordered: true, items: ["First step", "Second step", "Third step"] },
    ]);
  });

  it("recognizes horizontal rules BEFORE bullet lists", () => {
    const blocks = parseAssistantBlocks("---\n***\n___\n- real bullet");
    expect(blocks[0]).toEqual({ type: "hr" });
    expect(blocks[1]).toEqual({ type: "hr" });
    expect(blocks[2]).toEqual({ type: "hr" });
    expect(blocks[3]).toEqual({ type: "list", ordered: false, items: ["real bullet"] });
  });

  it("parses pipe tables, removes separator rows and splits header from data", () => {
    const blocks = parseAssistantBlocks(
      "| Name | Status |\n| --- | :---: |\n| API | Running |\n| Web | Done |",
    );
    expect(blocks).toEqual([
      {
        type: "table",
        headers: ["Name", "Status"],
        rows: [
          ["API", "Running"],
          ["Web", "Done"],
        ],
      },
    ]);
  });

  it("caps pipe tables at 6 columns, pads short rows and caps 20 data rows", () => {
    const wide = `| a | b | c | d | e | f | g | h |\n|---|---|---|---|---|---|---|---|\n| only-one |`;
    const wideTable = parseAssistantBlocks(wide)[0];
    expect(wideTable.type).toBe("table");
    if (wideTable.type === "table") {
      expect(wideTable.headers).toHaveLength(6);
      expect(wideTable.rows[0]).toEqual(["only-one", "", "", "", "", ""]);
    }

    const manyRows = ["| H |", "|---|", ...Array.from({ length: 25 }, (_, i) => `| r${i + 1} |`)].join("\n");
    const manyTable = parseAssistantBlocks(manyRows)[0];
    expect(manyTable.type).toBe("table");
    if (manyTable.type === "table") {
      expect(manyTable.rows).toHaveLength(20);
      expect(manyTable.rows[19]).toEqual(["r20"]);
    }
  });

  it("preserves fenced bash code verbatim without markdown formatting inside", () => {
    const code = "curl -s https://example.com \\\n  -H 'Authorization: Bearer x'\n# not a heading\n- not a bullet";
    const blocks = parseAssistantBlocks(`\`\`\`bash\n${code}\n\`\`\``);
    expect(blocks).toEqual([{ type: "code", lang: "bash", code }]);
  });

  it("unwraps whole-reply ```markdown and ```md fences into real blocks recursively", () => {
    const wrapped = "```markdown\n# Status\n\n- One\n- Two\n\n```md\n## Inner\n```\n```";
    const blocks = parseAssistantBlocks(wrapped);
    expect(blocks.some((b) => b.type === "code")).toBe(false);
    expect(blocks).toEqual([
      { type: "heading", level: 1, text: "Status" },
      { type: "list", ordered: false, items: ["One", "Two"] },
      { type: "heading", level: 2, text: "Inner" },
    ]);
  });

  it("handles unclosed fenced code blocks safely without losing content", () => {
    expect(() => parseAssistantBlocks("Before\n\n```ts\nconst x = 1;\nconst y = 2;")).not.toThrow();
    const blocks = parseAssistantBlocks("Before\n\n```ts\nconst x = 1;\nconst y = 2;");
    expect(blocks[0]).toEqual({ type: "paragraph", text: "Before" });
    expect(blocks[1]).toEqual({ type: "code", lang: "ts", code: "const x = 1;\nconst y = 2;" });
  });

  it("keeps <script> and HTML payloads as plain text data only", () => {
    const payload = 'Hello <script>window.alert("xss")</script> & <img src=x onerror=alert(1)>';
    const blocks = parseAssistantBlocks(payload);
    expect(blocks).toEqual([{ type: "paragraph", text: payload }]);
    expect(JSON.stringify(blocks)).not.toContain("innerHTML");
  });

  it("strips markdown images down to plain alt text without link/image tokens", () => {
    const blocks = parseAssistantBlocks("Here is a diagram: ![Architecture](https://evil.test/a.png) inline");
    expect(blocks[0]).toEqual({ type: "paragraph", text: "Here is a diagram: Architecture inline" });
    const inline = parseAssistantInline("![logo](javascript:alert(1)) after");
    expect(inline.every((t) => t.type !== "link")).toBe(true);
    expect(inline.map((t) => (t.type === "text" ? t.text : "")).join("")).toBe("logo after");
  });

  it("normalizes CRLF line endings", () => {
    const blocks = parseAssistantBlocks("## Title\r\n\r\n- item 1\r\n- item 2");
    expect(blocks).toEqual([
      { type: "heading", level: 2, text: "Title" },
      { type: "list", ordered: false, items: ["item 1", "item 2"] },
    ]);
  });
});

describe("parseAssistantInline", () => {
  it("tokenizes bold and inline code spans", () => {
    const tokens = parseAssistantInline("Use **three** tasks and run `npm test` now");
    expect(tokens).toEqual([
      { type: "text", text: "Use " },
      { type: "bold", text: "three" },
      { type: "text", text: " tasks and run " },
      { type: "code", text: "npm test" },
      { type: "text", text: " now" },
    ]);
  });

  it("keeps markdown syntax inside backtick code spans literal", () => {
    const tokens = parseAssistantInline("`**not bold** [x](https://evil.test)`");
    expect(tokens).toEqual([{ type: "code", text: "**not bold** [x](https://evil.test)" }]);
  });

  it("never turns javascript: or data: markdown links into link tokens", () => {
    for (const url of ["javascript:alert(1)", "data:text/html;base64,PHNjcmlwdD4=", "vbscript:msgbox(1)"]) {
      const tokens = parseAssistantInline(`[Click me](${url})`);
      expect(tokens.some((t) => t.type === "link")).toBe(false);
      expect(isSafeAssistantHref(url)).toBe(false);
    }
  });

  it("rejects protocol-relative and backslash links as clickable tokens", () => {
    const unsafe = [
      "//evil.example",
      "///evil.example",
      String.raw`/\evil.example`,
      String.raw`/\evil.example`,
      String.raw`https:\\evil.example/path`,
      "//\t/evil.example",
    ];
    for (const href of unsafe) {
      expect(isSafeAssistantHref(href)).toBe(false);
      const tokens = parseAssistantInline(`[Project settings](${href})`);
      expect(tokens.some((t) => t.type === "link")).toBe(false);
    }
    expect(isSafeAssistantHref("/tasks")).toBe(true);
    expect(isSafeAssistantHref("/settings/mcp?tab=tokens#keys")).toBe(true);
    expect(isSafeAssistantHref("https://flightplan.ai/docs")).toBe(true);
  });

  it("allows https://, http:// and / links and bare https URLs only", () => {
    const tokens = parseAssistantInline(
      "See [docs](https://flightplan.ai/docs), [local](/tasks) and https://status.example.com.",
    );
    const links = tokens.filter((t) => t.type === "link");
    expect(links).toEqual([
      { type: "link", label: "docs", href: "https://flightplan.ai/docs" },
      { type: "link", label: "local", href: "/tasks" },
      { type: "link", label: "https://status.example.com", href: "https://status.example.com" },
    ]);
  });

  it("treats unclosed inline markup as plain text without throwing", () => {
    expect(parseAssistantInline("A **unclosed and `tick")).toEqual([
      { type: "text", text: "A **unclosed and `tick" },
    ]);
  });
});
