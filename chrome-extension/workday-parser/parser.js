const FIELD_SELECTORS = {
    job_title: ['[data-automation-id="jobPostingHeader"]', '#jobPostingHeader', 'h1'],
    company_name: ['[data-automation-id="companyName"]', '#companyName', '[data-automation-id="company"]', '#company'],
    location: ['[data-automation-id="locations"]', '#locations', '[data-automation-id="location"]', '#location'],
    requisition_id: [
        '[data-automation-id="requisitionId"]',
        '[data-automation-id="jobRequisitionId"]',
        '[data-automation-id="jobReqId"]',
        '#requisitionId',
        '#jobRequisitionId',
        '#jobReqId'
    ],
    employment_type: ['[data-automation-id="time"]', '#time', '[data-automation-id="employmentType"]', '#employmentType'],
    posted_date: ['[data-automation-id="postedOn"]', '#postedOn'],
    work_mode: ['[data-automation-id="remoteType"]', '#remoteType', '[data-automation-id="workArrangement"]', '#workArrangement']
};

const STATUS_SELECTORS = [
    '[data-automation-id="applicationStatus"]',
    '[data-automation-id="application-status"]',
    '[data-automation-id="applicationStage"]',
    '[data-automation-id="stage"]',
    '[data-automation-id*="applicationStatus" i]',
    '[aria-label*="application status" i]',
    '[aria-label*="application stage" i]'
];

const STATUS_PATTERNS = [
    { status: 'Round 2', pattern: /\b(?:round\s*2|second\s+round|2nd\s+round)\b/i },
    { status: 'Withdrawn', pattern: /\b(?:withdrawn|withdrawal)\b/i },
    { status: 'Rejected', pattern: /\b(?:rejected|not selected|no longer under consideration)\b/i },
    { status: 'Offer', pattern: /\b(?:offer extended|offer received|offer)\b/i },
    { status: 'Interviewing', pattern: /\b(?:interviewing|interview|phone screen|screening)\b/i },
    { status: 'Applied', pattern: /\b(?:application submitted|application received|under review|in review|submitted|applied)\b/i }
];

function clean(value) {
    return (value || '').replace(/\s+/g, ' ').trim();
}

function findRequisitionIds(value) {
    const pattern = /(?:^|[^A-Z0-9])((?:JR-\d{4,}|REQ-\d{4,}|R\d{4,}|REF\d{4,}[A-Z]?))(?=$|[^A-Z0-9])/gi;
    return [...clean(value).matchAll(pattern)].map((match) => match[1]);
}

function normalize(value) {
    let text = clean(value);
    const prefixes = [
        'job title',
        'company',
        'location',
        'locations',
        'job requisition id',
        'requisition id',
        'time type',
        'employment type',
        'posted on',
        'remote type',
        'work arrangement',
        'work location',
        'work mode'
    ];

    for (const prefix of prefixes) {
        if (text.toLowerCase().startsWith(prefix + ' ')) {
            text = text.slice(prefix.length).trim();
        }
    }

    return clean(text);
}

function read(selector) {
    const el = document.querySelector(selector);
    return clean(el ? (el.innerText || el.textContent || '') : '');
}

function firstMatch(selectors) {
    for (const selector of selectors) {
        const value = read(selector);
        if (value) return normalize(value);
    }
    return '';
}

function cleanCompany(value) {
    let text = normalize(value);
    if (!text) return '';

    text = text.replace(/^At\s+/i, '');
    text = text.replace(/\/careers\/.*$/i, '');
    text = text.replace(/\s+(?:benefits|please note|equal employment|life at|about us|careers)\b.*$/i, '');
    text = text.replace(/\s*[|–-]\s*.*$/, '');

    return clean(text);
}

function extractCompanyName() {
    const direct = firstMatch(FIELD_SELECTORS.company_name);
    if (direct) return cleanCompany(direct);

    const bodyText = clean(document.body ? (document.body.innerText || '') : '');
    const match = bodyText.match(/At\s+([A-Z][A-Za-z0-9&.\- ]{1,40})\s*,/i);
    if (match) return cleanCompany(match[1]);

    const host = (window.location.hostname || '').toLowerCase();
    const candidate = host
        .split('.')
        .filter(Boolean)
        .find((part) => !['workday', 'workdayjobs', 'myworkdayjobs', 'myworkday', 'com', 'net', 'org', 'io'].includes(part));

    if (candidate) return cleanCompany(candidate.replace(/[-_]/g, ' '));

    return '';
}

function hasJobDetailDom() {
    return !!document.getElementById('job-posting-details') ||
        !!document.getElementById('jobPostingHeader') ||
        !!document.getElementById('requisitionId') ||
        !!document.querySelector('[data-automation-id="jobPostingHeader"]');
}

function extractJobDetails() {
    if (!hasJobDetailDom()) {
        return {
            job_title: '',
            company_name: '',
            location: '',
            requisition_id: '',
            employment_type: '',
            posted_date: '',
            work_mode: ''
        };
    }

    return {
        job_title: firstMatch(FIELD_SELECTORS.job_title),
        company_name: extractCompanyName(),
        location: firstMatch(FIELD_SELECTORS.location),
        requisition_id: findRequisitionIds(window.location.href)[0] ||
            firstMatch(FIELD_SELECTORS.requisition_id),
        employment_type: firstMatch(FIELD_SELECTORS.employment_type),
        posted_date: firstMatch(FIELD_SELECTORS.posted_date),
        work_mode: firstMatch(FIELD_SELECTORS.work_mode)
    };
}

function getStatusFromText(value) {
    const text = clean(value);
    const matches = STATUS_PATTERNS
        .filter(({ pattern }) => pattern.test(text))
        .map(({ status }) => status);
    const uniqueStatuses = [...new Set(matches)];
    return uniqueStatuses.length === 1 ? uniqueStatuses[0] : '';
}

function getStatusText(value, status) {
    const pattern = STATUS_PATTERNS.find((entry) => entry.status === status)?.pattern;
    return clean(value).match(pattern)?.[0] || status;
}

function getApplicationJobUrl(statusElement) {
    let container = statusElement;
    for (let depth = 0; container && depth < 10; depth += 1, container = container.parentElement) {
        const jobLinks = [...new Set(
            [...container.querySelectorAll('a[href]')]
                .filter((link) => /\/jobs?(?:\/|$)/i.test(new URL(link.href).pathname))
                .map((link) => link.href)
        )];
        if (jobLinks.length === 1) return jobLinks[0];
        if (jobLinks.length > 1) return '';
    }

    const pageJobLinks = [...new Set(
        [...document.querySelectorAll('a[href]')]
            .filter((link) => /\/jobs?(?:\/|$)/i.test(new URL(link.href).pathname))
            .map((link) => link.href)
    )];
    if (pageJobLinks.length === 1) return pageJobLinks[0];

    return /\/jobs?(?:\/|$)/i.test(window.location.pathname) ? window.location.href : '';
}

function getApplicationRequisitionId(statusElement, bodyText) {
    const requisitionSelector = FIELD_SELECTORS.requisition_id.join(',');
    let container = statusElement;
    for (let depth = 0; container && depth < 10; depth += 1, container = container.parentElement) {
        const requisitionElement = container.querySelector(requisitionSelector);
        const requisitionValue = requisitionElement?.value ||
            requisitionElement?.innerText ||
            requisitionElement?.textContent ||
            '';
        if (clean(requisitionValue)) return normalize(requisitionValue);

        const containerText = clean(container.innerText || container.textContent || '');
        const containerIds = findRequisitionIds(containerText);
        if (containerIds.length === 1) return containerIds[0];
    }

    const requisitionElements = [...document.querySelectorAll(requisitionSelector)];
    if (requisitionElements.length === 1) {
        const value = requisitionElements[0].value ||
            requisitionElements[0].innerText ||
            requisitionElements[0].textContent ||
            '';
        if (clean(value)) return normalize(value);
    }

    const bodyIds = findRequisitionIds(bodyText);
    return bodyIds.length === 1 ? bodyIds[0] : '';
}

function extractApplicationStatus() {
    const bodyText = clean(document.body ? document.body.innerText : '');
    const isApplicationPage =
        /\/(?:candidate|application|applications|myapplications)\b/i.test(window.location.pathname) ||
        /\bmy applications?\b|\bapplication\s+(?:status|stage|under review|in review)\b/i.test(bodyText);
    if (!isApplicationPage) return null;

    const statusElements = [...new Set(
        STATUS_SELECTORS.flatMap((selector) => [...document.querySelectorAll(selector)])
    )];
    const candidates = statusElements
        .map((element) => {
            const text = clean(element.getAttribute('aria-label') || element.innerText || element.textContent || '');
            return { element, text, status: getStatusFromText(text) };
        })
        .filter(({ status }) => status);

    let statusElement = null;
    let statusText = '';
    let applicationStatus = '';

    if (candidates.length === 1) {
        ({ element: statusElement, text: statusText, status: applicationStatus } = candidates[0]);
        statusText = getStatusText(statusText, applicationStatus);
    } else if (candidates.length > 1) {
        statusText = '';
    } else {
        applicationStatus = getStatusFromText(bodyText);
        if (applicationStatus) {
            statusText = getStatusText(bodyText, applicationStatus);
        }
    }

    const jobUrl = getApplicationJobUrl(statusElement);
    const requisitionId = findRequisitionIds(jobUrl)[0] ||
        getApplicationRequisitionId(statusElement, bodyText) ||
        '';

    return {
        application_tracking_page: true,
        application_status: applicationStatus,
        application_status_text: statusText,
        application_requisition_id: requisitionId,
        application_job_url: jobUrl
    };
}