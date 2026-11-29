export interface AwsIotConfig {
    endpoint: string;
    region: string;
    clientId: string;
    certPath: string;
    keyPath: string;
    caPath: string;
}
export declare function loadAwsIotConfig(): AwsIotConfig;
