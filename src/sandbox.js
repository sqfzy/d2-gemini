// src/sandbox.js

const WASM_PATH = '../lib/d2.wasm';
const go = new Go();

// 使用 Promise 来锁定初始化过程，防止并发调用
let initPromise = null;
let isReady = false;

// 初始化 Wasm 的核心逻辑
async function _doInit() {
    console.log("[D2 Sandbox] Starting Wasm initialization...");
    try {
        const response = await fetch(WASM_PATH);
        if (!response.ok) throw new Error(`Failed to fetch wasm: ${response.status}`);

        let instance;
        // 优先使用流式编译 (InstantiateStreaming)
        if (WebAssembly.instantiateStreaming) {
            const result = await WebAssembly.instantiateStreaming(response, go.importObject);
            instance = result.instance;
        } else {
            // 回退方案
            const bytes = await response.arrayBuffer();
            const result = await WebAssembly.instantiate(bytes, go.importObject);
            instance = result.instance;
        }

        // 运行 Go 程序 (注意：这里不要 await go.run，因为我们的 Go main 函数会永久阻塞)
        go.run(instance);

        // 等待 Go 函数挂载到 globalThis
        let checks = 0;
        while (!globalThis.d2_render && checks < 100) { // 增加检查次数到 100
            await new Promise(r => setTimeout(r, 50));
            checks++;
        }
        
        if (!globalThis.d2_render) throw new Error("d2_render function missing after timeout");
        
        isReady = true;
        console.log("[D2 Sandbox] Engine Ready");
        
    } catch (e) {
        console.error("[D2 Sandbox] Init failed:", e);
        // 如果初始化失败，重置 promise 以便允许重试
        initPromise = null;
        throw e;
    }
}

// 获取初始化的 Promise (单例模式)
function ensureWasmInitialized() {
    if (isReady) return Promise.resolve();
    
    if (!initPromise) {
        initPromise = _doInit();
    }
    return initPromise;
}

// 监听来自 Content Script (父页面) 的消息
window.addEventListener('message', async (event) => {
    const { action, id, code } = event.data;

    if (action === 'render') {
        try {
            // 懒加载：只有在真正请求渲染时才初始化
            await ensureWasmInitialized();

            if (!globalThis.d2_render) throw new Error("Wasm not initialized correctly");

            // 调用 Go 函数
            // 注意：CSP 允许 unsafe-eval 是为了这里的 dagre.js 内部逻辑
            const result = globalThis.d2_render(code);

            if (result.error) {
                event.source.postMessage({ action: 'render_error', id, error: result.error }, event.origin);
            } else {
                event.source.postMessage({ action: 'render_success', id, svg: result.svg }, event.origin);
            }
        } catch (e) {
            event.source.postMessage({ action: 'render_error', id, error: e.message || "Unknown error" }, event.origin);
        }
    }
});
