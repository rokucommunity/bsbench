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

## Other suite options

| Option | Example | What it does |
|---|---|---|
| `supportedThreads` | `["main", "render"]` | Threads to run on. Default: `main`, `render` and `task` |
| `componentExtends` + `depth` | `"Group"`, `4` | Run the suite inside a generated chain of components that many levels deep (for `m.top` and inheritance costs) |
| `description` | `"..."` | Shown on the results pages |
| `key`, `aliases` | see below | Keep results history across renames |

## Names, keys and renames

Stored results are identified by a key derived from the suite and test names (`IsNumber` becomes `is-number`, `"multi type check"` becomes `multi-type-check`). Changing only capitalization, spacing or punctuation keeps the same key, so history carries over. The build fails if two tests in a suite end up with the same key.

When you rename for real, add the old name as an alias, or the old results are orphaned:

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
