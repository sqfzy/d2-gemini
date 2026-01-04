#!/bin/bash
set -e

# 创建目录结构
mkdir -p lib src

echo "-> Check Go installation..."
if ! command -v go &> /dev/null; then
    echo "Go not found. Please install go (pacman -S go)"
    exit 1
fi

echo "-> Locating wasm_exec.js..."
# 尝试查找 wasm_exec.js
GOROOT=$(go env GOROOT)
WASM_EXEC_PATH=""

# 常见路径列表
POSSIBLE_PATHS=(
    "$GOROOT/misc/wasm/wasm_exec.js"
    "$GOROOT/lib/wasm/wasm_exec.js"
    "/usr/lib/go/misc/wasm/wasm_exec.js"
    "/usr/lib/go/lib/wasm/wasm_exec.js"
    "/usr/share/go/misc/wasm/wasm_exec.js"
)

for p in "${POSSIBLE_PATHS[@]}"; do
    if [ -f "$p" ]; then
        WASM_EXEC_PATH="$p"
        break
    fi
done

if [ -z "$WASM_EXEC_PATH" ]; then
    echo "   Searching system-wide..."
    WASM_EXEC_PATH=$(find /usr/lib/go* /usr/share/go* -name wasm_exec.js -print -quit 2>/dev/null)
fi

if [ -f "$WASM_EXEC_PATH" ]; then
    echo "-> Found wasm_exec.js at: $WASM_EXEC_PATH"
    cp "$WASM_EXEC_PATH" lib/
else
    echo "Error: Could not find 'wasm_exec.js'. Check your Go installation."
    exit 1
fi

echo "-> Creating Go Wasm entrypoint..."
mkdir -p d2-wasm-build
cd d2-wasm-build

if [ ! -f go.mod ]; then
    go mod init d2-wasm-renderer
fi

echo "-> Downloading D2 library (latest)..."
# 获取核心库和必要的子包
go get oss.terrastruct.com/d2@latest
go get oss.terrastruct.com/d2/d2layouts/d2dagrelayout@latest
go get oss.terrastruct.com/d2/lib/textmeasure@latest
# 显式获取 d2graph 以便在 main.go 中使用接口
go get oss.terrastruct.com/d2/d2graph@latest

# 创建 main.go (适配 D2 最新 API)
cat <<EOF > main.go
package main

import (
	"context"
	"syscall/js"

	"oss.terrastruct.com/d2/d2lib"
	"oss.terrastruct.com/d2/d2renderers/d2svg"
	"oss.terrastruct.com/d2/lib/textmeasure"
	"oss.terrastruct.com/d2/d2graph"
	"oss.terrastruct.com/d2/d2layouts/d2dagrelayout"
)

func render(this js.Value, args []js.Value) interface{} {
	if len(args) == 0 {
		return js.ValueOf(map[string]interface{}{"error": "No input code provided"})
	}
	inputCode := args[0].String()
	
    // 1. 初始化 Ruler (文本测量)
	ruler, err := textmeasure.NewRuler()
	if err != nil {
		return js.ValueOf(map[string]interface{}{"error": "Ruler init failed: " + err.Error()})
	}

    // 2. 准备编译选项
    // 使用 LayoutResolver 直接注入布局引擎，避免字符串查找导致的 panic
	compileOpts := &d2lib.CompileOptions{
		Ruler:  ruler,
		LayoutResolver: func(engine string) (d2graph.LayoutGraph, error) {
			return d2dagrelayout.DefaultLayout, nil
		},
	}

    // 3. 准备渲染选项
    var themeID int64 = 0 // 0 对应默认主题
	renderOpts := &d2svg.RenderOpts{
		ThemeID: &themeID,
	}
	
	// 4. 编译
	diagram, _, err := d2lib.Compile(context.Background(), inputCode, compileOpts, renderOpts)
	
	result := make(map[string]interface{})

	if err != nil {
		result["error"] = err.Error()
		return js.ValueOf(result)
	}

	// 5. 渲染 SVG
	out, err := d2svg.Render(diagram, renderOpts)

	if err != nil {
		result["error"] = err.Error()
		return js.ValueOf(result)
	}

	result["svg"] = string(out)
	return js.ValueOf(result)
}

func main() {
	c := make(chan struct{}, 0)
	js.Global().Set("d2_render", js.FuncOf(render))
	println("D2 Wasm initialized")
	<-c
}
EOF

echo "-> Compiling D2 to Wasm..."
GOOS=js GOARCH=wasm go build -o ../lib/d2.wasm -ldflags="-s -w" main.go

echo "-> Done! Wasm binary created at lib/d2.wasm"
cd ..
rm -rf d2-wasm-build
