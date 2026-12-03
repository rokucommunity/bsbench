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
