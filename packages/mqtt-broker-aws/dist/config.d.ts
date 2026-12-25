export interface AwsIotConfig {
    endpoint: string;
    region: string;
    clientId: string;
    certPath: string;
    caPath: string;
    dir: string;
}
export declare function loadAwsIotConfig(): AwsIotConfig;
