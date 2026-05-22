// Ambient typings for the @r-squared packages (which ship untyped).
// We only declare the modules; we use the public API loosely with `any`
// because typing the full Graphene SDK is out of scope for the spike.

declare module "@r-squared/rsquared-js-ws" {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export const Apis: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export const Manager: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export const ChainConfig: any;
}

declare module "@r-squared/rsquared-js" {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export const TransactionBuilder: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export const PrivateKey: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export const PublicKey: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export const Aes: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export const Login: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export const ChainStore: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export const ChainTypes: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export const FetchChain: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export const ops: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export const key: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export const hash: any;
}

declare module "lzma" {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lzma: any;
    export = lzma;
}

