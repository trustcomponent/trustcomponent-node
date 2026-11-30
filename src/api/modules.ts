import type { Configuration } from './runtime.js';
import { CaptchaVerificationsApi, AnalyticsServerEventsApi, AnalyticsWebsitesApi, MonitoringMonitorsApi, TaxValidationValidationsApi, TaxValidationSchedulesApi, TaxValidationValidationResultsApi, PlatformProjectsApi, PlatformEventsApi } from './apis/index.js';

export class CaptchaModuleBase {
    readonly verifications: CaptchaVerificationsApi;

    constructor(configuration: Configuration) {
        this.verifications = new CaptchaVerificationsApi(configuration);
    }
}

export class AnalyticsModule {
    readonly serverEvents: AnalyticsServerEventsApi;
    readonly websites: AnalyticsWebsitesApi;

    constructor(configuration: Configuration) {
        this.serverEvents = new AnalyticsServerEventsApi(configuration);
        this.websites = new AnalyticsWebsitesApi(configuration);
    }
}

export class MonitoringModule {
    readonly monitors: MonitoringMonitorsApi;

    constructor(configuration: Configuration) {
        this.monitors = new MonitoringMonitorsApi(configuration);
    }
}

export class TaxValidationModule {
    readonly validations: TaxValidationValidationsApi;
    readonly schedules: TaxValidationSchedulesApi;
    readonly validationResults: TaxValidationValidationResultsApi;

    constructor(configuration: Configuration) {
        this.validations = new TaxValidationValidationsApi(configuration);
        this.schedules = new TaxValidationSchedulesApi(configuration);
        this.validationResults = new TaxValidationValidationResultsApi(configuration);
    }
}

export class PlatformModule {
    readonly projects: PlatformProjectsApi;
    readonly events: PlatformEventsApi;

    constructor(configuration: Configuration) {
        this.projects = new PlatformProjectsApi(configuration);
        this.events = new PlatformEventsApi(configuration);
    }
}

export const SDK_VERSION = '0.0.1-beta.6';
export const API_VERSION = '0.0.1-beta.6';
