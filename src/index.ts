// Framework-agnostic error → ticket glue for Support. Works with React, Vue, plain
// JS — anything that can catch an HTTP error. Pairs with @deftstar/support-widget.
//
// On a server error you get the correlation id off the failed response; call
// reportServerError() to flush the buffered error to Support and open the widget's
// prefilled report form.

export interface SupportErrorConfig {
    /** Backend flush endpoint (from deftstar/support-laravel or gosupport). */
    flushUrl: string;
    /** Extra headers for the flush call, e.g. () => ({ Authorization: `Bearer ${token}` }). */
    flushHeaders?: () => Record<string, string>;
    /** Minimum status treated as a server error. Default 500. */
    minStatus?: number;
}

export interface CapturedError {
    requestId?: string;
    message?: string;
    status: number;
}

declare global {
    interface Window {
        SupportWidget?: {
            reportError: (report: {
                errorRef: { source?: string; externalId: string; message?: string; url?: string };
                type?: string;
                subject?: string;
                body?: string;
            }) => void;
        };
    }
}

/**
 * Report-gated: flush the buffered server error to Support (only now that the user
 * reported) and open the widget's prefilled "report a problem" form.
 */
export async function reportServerError(
    config: SupportErrorConfig,
    err: CapturedError
): Promise<void> {
    try {
        if (err.requestId) {
            await fetch(config.flushUrl, {
                method: 'POST',
                credentials: 'include',
                headers: {
                    'Content-Type': 'application/json',
                    ...(config.flushHeaders?.() ?? {}),
                },
                body: JSON.stringify({ requestId: err.requestId }),
            });
        }
    } catch {
        // best-effort; still open the report form
    }
    const message = err.message || 'Something went wrong on our side.';
    window.SupportWidget?.reportError?.({
        errorRef: {
            source: 'local',
            externalId: err.requestId ?? `client-${Date.now()}`,
            message,
        },
        type: 'bug',
        subject: `Error: ${message}`,
    });
}

/**
 * Build an axios response-error handler that offers to report 5xx. Wire it with:
 *   axios.interceptors.response.use(null, createAxiosErrorHandler(config, ctx => ...))
 * Your `notify` callback shows UI (snackbar/toast) and calls ctx.report() on opt-in.
 */
export function createAxiosErrorHandler(
    config: SupportErrorConfig,
    notify: (ctx: CapturedError & { report: () => Promise<void> }) => void
) {
    const min = config.minStatus ?? 500;
    return (error: any) => {
        const status: number | undefined = error?.response?.status;
        if (typeof status === 'number' && status >= min) {
            const requestId =
                error.response?.headers?.['x-request-id'] ??
                error.response?.headers?.get?.('x-request-id') ??
                undefined;
            const message = error.response?.data?.message;
            notify({
                requestId,
                message,
                status,
                report: () => reportServerError(config, { requestId, message, status }),
            });
        }
        return Promise.reject(error);
    };
}

/**
 * Inspect a fetch Response and, if it's a server error, hand you a reporter. Call
 * inside your fetch wrapper: `const ctx = inspectResponse(res, config); if (ctx) notify(ctx)`.
 */
export function inspectResponse(
    res: Response,
    config: SupportErrorConfig,
    message?: string
): (CapturedError & { report: () => Promise<void> }) | null {
    const min = config.minStatus ?? 500;
    if (res.status < min) return null;
    const requestId = res.headers.get('x-request-id') ?? undefined;
    return {
        requestId,
        message,
        status: res.status,
        report: () => reportServerError(config, { requestId, message, status: res.status }),
    };
}
