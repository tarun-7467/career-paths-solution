let lastByTab = {};

const API_BASE = 'http://localhost:8000';

async function requestWorkdayStatus(payload, preview = false) {
    const { careerPathsApiToken } = await chrome.storage.local.get('careerPathsApiToken');
    if (!careerPathsApiToken) {
        return {
            statusUpdateOk: false,
            error: 'Log in to the extension before checking application status.'
        };
    }

    const response = await fetch(`${API_BASE}/api/job-applications/status/`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${careerPathsApiToken}`
        },
        body: JSON.stringify({
            status: payload.application_status,
            requisition_id: payload.application_requisition_id || '',
            job_url: payload.application_job_url || '',
            stage_text: payload.application_status_text || '',
            preview
        })
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        return {
            statusUpdateOk: false,
            error: result.detail || `Status update failed (HTTP ${response.status}).`
        };
    }

    return { statusUpdateOk: true, ...result };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type === 'PAGE_DETECTION') {
        const tabId = sender.tab?.id;
        if (tabId) {
            lastByTab[tabId] = { ...msg.payload, tabId, time: Date.now() };
            chrome.storage.local.set({ lastByTab });
        }
        sendResponse({ stored: true });
        return;
    }

    if (msg?.type === 'PREVIEW_WORKDAY_STATUS' || msg?.type === 'SYNC_WORKDAY_STATUS') {
        requestWorkdayStatus(
            msg.payload || {},
            msg.type === 'PREVIEW_WORKDAY_STATUS'
        )
            .then(sendResponse)
            .catch((error) => {
                console.error('Failed to sync Workday application status:', error);
                sendResponse({
                    statusUpdateOk: false,
                    error: error.message || 'Status update request failed.'
                });
            });
        return true;
    }

    if (msg?.type === 'GET_LAST_DETECTION') {
        const tabId = msg.tabId;
        if (tabId && lastByTab[tabId]) {
            sendResponse(lastByTab[tabId]);
            return;
        }

        chrome.storage.local.get('lastByTab', (res) => {
            const map = res.lastByTab || {};
            sendResponse(tabId ? map[tabId] || null : null);
        });
        return true;
    }
});