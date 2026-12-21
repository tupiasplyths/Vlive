export type PushPermissionStatus = 'granted' | 'denied' | 'undetermined' | 'unsupported';

export interface PushNotificationStatus {
	enabled: boolean;
	permission: PushPermissionStatus;
	supported: boolean;
	backgroundSupported: boolean;
	backgroundRegistered: boolean;
	seedingPending: boolean;
}
