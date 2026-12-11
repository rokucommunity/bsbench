# Writing benchmarks

Benchmarks live in `src/source/benchmarks/`, one suite per `.bs` file.

## Suites and tests

A suite is a namespace with a `@suite()` annotation. Each `sub` with a `@test("name")` annotation is a test, and the tests in a suite are compared against each other.

```brighterscript
@suite()
namespace StringConcatenation
    sub setup()
        name = "world"
    end sub

    @test("plus operator")
    sub _()
        result = "hello " + name
    end sub

    @test("template string")
    sub _()
        result = `hello ${name}`
    end sub
end namespace
```

- The body of each test is what gets timed. The plugin wraps it in a `for` loop and times the loop with `roTimeSpan`.
- `setup()` and `teardown()` are copied into every test, outside the timed loop. Variables from `setup()` are available in each test.
- Name test functions `_`. The plugin gives them unique names. Tests can't take parameters.
- Variables you only assign (like `result` above) don't trigger unused-variable warnings: the plugin suppresses them.

## Variants

Run every test with several inputs. Each value becomes its own row in the results:

```brighterscript
@suite({
    variants: {
        value: [1, "a"]
    }
})
namespace IsNumber
    sub setup()
        value = variant.value
    end sub

    @test("getInterface")
    sub _()
        result = GetInterface(value, "ifInt") <> invalid
    end sub
end namespace
```

Several variant keys produce every combination of their values.

## Describing a suite

The website shows each suite as a card in the benchmark library and on its own page, so give it a title, a category and a one-line description:

```brighterscript
' Template strings are transpiled to concatenation, so this is really comparing ways
' of building the same string.
'
' Markdown works here, including `code` and lists.
@suite({
    title: "Joining strings"
    category: "Strings"
    description: "Ten ways to join 26 strings: `+`, `join`, `.format()` and more."
    question: "Join strings"
})
namespace StringConcatenation
```

- **`title`**: what the suite is called on the site. Defaults to the namespace name.
- **`category`**: the topic's name as the site shows it, e.g. `"Strings"` or `"SceneGraph"`. Suites with the same name are grouped together, so reuse an existing one when it fits. The site's list of topics is whatever the suites use.
- **`description`**: one or two sentences on what's being compared. Use backticks for code.
- **`question`**: the task the suite answers, short and without "What's the fastest way to" (the site already asks that), e.g. "Check if a value is a number". Used as the heading on the site instead of the title.
- **The comment block directly above `@suite`** is the suite's write-up: markdown shown under "About this benchmark". Explain why the comparison matters or what's surprising, not the numbers, which the site shows for you.

Tests can have descriptions too: `@test({ name: "push and join", description: "..." })`.

Cards on the site show one line of each test's code: by default the first line of its body, without a leading `result = `. If that line doesn't say much (setup-like first lines, long expressions), pick the line yourself: `@test({ name: "getInterface", snippet: "GetInterface(value, ""ifString"") <> invalid" })`.

Mark the way most code does it today with `common: true`, for example `@test({ name: "multi type check", common: true })`. The home page's "Quick wins" lists the suites where the common way is much slower than the fastest approach, biggest gain first, so marking it is how a suite gets there. Only mark it when the tests are directly comparable (same input, same scenario).

When the same approaches are measured in several scenarios that can't be variants (because the code itself differs, like spreading 2 vs. 32 literal elements), tag each test with the scenario (`case`) and the way of doing it (`approach`):

```brighterscript
@test({ case: "2 elements", approach: "push" })
@test({ case: "2 elements", approach: "append literal" })
```

The name defaults to `"<case>: <approach>"`. Approaches are only compared within a case, and the site ranks them by their average across cases ("fastest in 17 of 22 cases"), with a chart and table per case. If one test in a suite is tagged, every non-baseline test must be, and every case needs at least two approaches; the build warns otherwise.

A test that's only there for reference, like doing the work inline to show what a function call costs, can be marked as a baseline: `@test({ name: "1 + 1", baseline: true })`. The site still shows it, tagged "baseline", but it's never ranked or called the fastest, and the other tests are compared with each other, not with it.

## Other suite options

| Option | Example | What it does |
|---|---|---|
| `supportedThreads` | `["main", "render"]` | Threads to run on. Default: `main`, `render` and `task`. A single test can narrow this further with `@test({ name: "...", threads: ["main", "task"] })`, for things that only work on some threads (many `ro*` objects can't be created on the render thread) |
| `firmware` (on `@test`) | `@test({ name: "...", firmware: ">=15.3" })` | Run the test only on devices whose Roku OS version is in the range; others print `skipped: ...` and move on. Space-separated comparators must all match (`">=12.0 <15.3"`), and the operators are `>=`, `<=`, `>`, `<` and `=`. Use it for APIs that only exist on some Roku OS versions, like `roUtils.isNumber` (15.3+) |
| `componentExtends` + `depth` | `"Group"`, `4` | Run the suite inside a generated chain of components that many levels deep (for `m.top` and inheritance costs) |
| `key`, `aliases` | see below | Keep results history across renames |

## Names, keys and renames

Stored results are identified by a key derived from the suite and test names (`IsNumber` becomes `is-number`, `"multi type check"` becomes `multi-type-check`). Changing only capitalization, spacing or punctuation keeps the same key, so history carries over. The build fails if two tests in a suite end up with the same key.

When you rename for real, add the old name as an alias, or the old results show up as a separate, retired benchmark until you do (renames are applied when results are read, so an alias added later reconnects the history):

```brighterscript
@suite({ aliases: ["OldSuiteName"] })
namespace NewSuiteName
    @test({ name: "new name", aliases: ["old name"] })
    sub _()
    end sub
end namespace
```

If a name has no letters or numbers (like `"" = ""`), give it an explicit key: `@test({ name: """"" = """"", key: "empty-eq-empty" })`.

Editing a test's code without renaming it is fine: every run records a hash of each test's code, and the results charts mark where it changed. See [Results format](results-format.md) for details.
