// src/content.js

// 创建隐藏的沙盒 iframe
const iframe = document.createElement('iframe');
iframe.src = chrome.runtime.getURL('src/sandbox.html');
iframe.style.display = 'none';
iframe.id = 'd2-sandbox-frame';
document.body.appendChild(iframe);

// 消息 ID 计数器
let msgId = 0;
const pendingRequests = new Map();

// 图标常量 (SVG)
const ICONS = {
    play: `<svg xmlns="http://www.w3.org/2000/svg" height="20" viewBox="0 -960 960 960" width="20" fill="currentColor"><path d="M320-200v-560l440 280-440 280Zm80-280Zm0 134 210-134-210-134v268Z"/></svg>`,
    loading: `<svg class="d2-spin" xmlns="http://www.w3.org/2000/svg" height="20" viewBox="0 -960 960 960" width="20" fill="currentColor"><path d="M480-80q-82 0-155-31.5t-127.5-86Q143-252 111.5-325T80-480q0-83 31.5-155.5t86-127Q252-817 325-848.5T480-880q17 0 28.5 11.5T520-840q0 17-11.5 28.5T480-800q-133 0-226.5 93.5T160-480q0 133 93.5 226.5T480-160q133 0 226.5-93.5T800-480q0-17 11.5-28.5T840-520q17 0 28.5 11.5T880-480q0 82-31.5 155t-86 127.5q-54.5 54.5-127 86T480-80Z"/></svg>`,
    close: `<svg xmlns="http://www.w3.org/2000/svg" height="20" viewBox="0 -960 960 960" width="20" fill="currentColor"><path d="m256-200-56-56 224-224-224-224 56-56 224 224 224-224 56 56-224 224 224 224-56 56-224-224-224 224Z"/></svg>`
};

// 监听沙盒返回的消息
window.addEventListener('message', (event) => {
    const { action, id, svg, error } = event.data;
    if (pendingRequests.has(id)) {
        const { resolve, reject } = pendingRequests.get(id);
        if (action === 'render_success') resolve(svg);
        else if (action === 'render_error') reject(new Error(error));
        pendingRequests.delete(id);
    }
});

function renderD2InSandbox(code) {
    return new Promise((resolve, reject) => {
        const id = ++msgId;
        pendingRequests.set(id, { resolve, reject });
        if (iframe.contentWindow) {
            iframe.contentWindow.postMessage({ action: 'render', id, code }, '*');
        } else {
            reject(new Error("Sandbox iframe not ready"));
        }
        setTimeout(() => {
            if (pendingRequests.has(id)) {
                pendingRequests.get(id).reject(new Error("Render timeout"));
                pendingRequests.delete(id);
            }
        }, 10000);
    });
}

function createRenderButton(preElement) {
    if (preElement.querySelector('.d2-gemini-btn')) return;

    // 创建容器以确保按钮布局正确
    const btn = document.createElement('button');
    btn.className = 'd2-gemini-btn';
    // 初始状态
    btn.innerHTML = `${ICONS.play}<span>Render D2</span>`;
    
    // 状态切换辅助函数
    const setLoading = (isLoading) => {
        btn.disabled = isLoading;
        if (isLoading) {
            btn.innerHTML = `${ICONS.loading}<span>Generating...</span>`;
            btn.classList.add('loading');
        } else {
            btn.innerHTML = `${ICONS.play}<span>Re-render</span>`;
            btn.classList.remove('loading');
        }
    };

    btn.onclick = async () => {
        try {
            setLoading(true);

            const codeElement = preElement.querySelector('code');
            if (!codeElement) throw new Error("Code not found");
            const rawCode = codeElement.innerText;

            const svgContent = await renderD2InSandbox(rawCode);

            // 检查是否已存在输出容器，如果存在则更新，否则创建
            let container = preElement.nextElementSibling;
            if (!container || !container.classList.contains('d2-svg-output')) {
                container = document.createElement('div');
                container.className = 'd2-svg-output';
                preElement.parentNode.insertBefore(container, preElement.nextSibling);
            }

            // 注入 SVG
            container.innerHTML = svgContent;
            
            // 添加一个简单的关闭/收起提示
            container.title = "Double click to hide";
            container.ondblclick = () => container.remove();

        } catch (e) {
            console.error(e);
            const errDiv = document.createElement('div');
            errDiv.className = 'd2-error-toast';
            errDiv.innerText = `Error: ${e.message}`;
            preElement.appendChild(errDiv);
            setTimeout(() => errDiv.remove(), 4000);
        } finally {
            setLoading(false);
        }
    };

    // 确保 pre 是相对定位，以便按钮绝对定位
    preElement.style.position = 'relative';
    preElement.appendChild(btn);
}

// 防抖动逻辑，避免频繁 DOM 操作
let timeout = null;
const observer = new MutationObserver((mutations) => {
    if (timeout) clearTimeout(timeout);
    timeout = setTimeout(() => {
        document.querySelectorAll('pre').forEach(pre => {
            const code = pre.querySelector('code');
            // 检查标记：d2, 或者代码内容特征
            if (code && (
                code.classList.contains('language-d2') || 
                code.innerText.includes('direction:') || 
                code.innerText.includes('shape:')
            )) {
               createRenderButton(pre);
            }
        });
    }, 200); // 200ms 防抖
});

observer.observe(document.body, { childList: true, subtree: true });
