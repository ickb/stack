import type { cccA } from "@ckb-ccc/core/advanced";
import type { SupportedChain } from "../../../src/constants.ts";

/**
 * Real block headers, as `get_header_by_number` answered them; see README.md beside this file.
 */
export const WORTH_CURVE_HEADERS: Record<SupportedChain, cccA.JsonRpcBlockHeader[]> = {
  mainnet: [
    {
      compact_target: "0x191c32e5",
      dao: "0xe82c63bbeecac73bbe66ed1291bb25006ec7ac26b739a00200a2ec808d170807",
      epoch: "0x4560191000e9f",
      extra_hash: "0x0000000000000000000000000000000000000000000000000000000000000000",
      hash: "0x10898dd0307ef95e9086794ae7070d2f960725d1dd1e0800044eb8d8b2547da6",
      nonce: "0xf6d9f0bc651b00000000000173370002",
      number: "0x4c4b40",
      parent_hash: "0x20307461b3c8f5b5c4c1f0914c0a31baa7a1c89dc5a4f7915b703b8c37f7544a",
      proposals_hash:
        "0xcbd1db9a326df291e43173d67cf3e8e99218fc23136b1c3ff9e3c4b3e29ad664",
      timestamp: "0x17b102a8d2e",
      transactions_root:
        "0x85a8452903d3dfd1d2284bf8c73011dd8c8bb466e0d0301c79fdb23c36e067fe",
      version: "0x0",
    },
    {
      compact_target: "0x190aab18",
      dao: "0x723686fb84e296497c79e6e3b1ae27002cc22a4a7d2a2605009ab52f163f3307",
      epoch: "0x5a3058d001df9",
      extra_hash: "0x0000000000000000000000000000000000000000000000000000000000000000",
      hash: "0xe784f617bf1e13a3ac1a564e361b7e6298364193246e11cd328243f329f3592d",
      nonce: "0x9466875d89679b0b00000000f2c165c3",
      number: "0x989680",
      parent_hash: "0xfbd5f7894572f66062d8421a1cea7bddbae41b25fb5214f8a23488578d7acf30",
      proposals_hash:
        "0x38f2e216b096345e7f41fee8fd42d8880e78f2e9178c47ba5ad130e48c7216cc",
      timestamp: "0x18842b40e4c",
      transactions_root:
        "0x17b6fc259ad86b0397e10bd061c59158eb90ba0e2267020d38ed439d3dcc4d41",
      version: "0x0",
    },
    {
      compact_target: "0x19051afe",
      dao: "0x145cd11e6345be527ed609411e3b290028bfe51165f5910700869b0803373507",
      epoch: "0x70800eb002bc6",
      extra_hash: "0x51468d850b74b45f93a6ee9bf302a6ad09e5e6996c794460a659d1dc702b7097",
      hash: "0xb4da23a733f12e0e855d21cfda68dd69121e44b529f9a8b5ef2f6ef63d48948e",
      nonce: "0x5f0c28982515000000000001aa91cd70",
      number: "0xe4e1c0",
      parent_hash: "0x5e0e40ead411e10d0bf18608b816ce5d4d51c953f7e724f29e1458927c73d476",
      proposals_hash:
        "0xf819622df6ac5f84757c541fe1d3087d693e38f66b2a38f8ff268b87cca07242",
      timestamp: "0x1941e88e795",
      transactions_root:
        "0xb4390742972feea009006bd9dbadcbf3d80c5bf9c5c4ba913fc0b2439ea7ee13",
      version: "0x0",
    },
    {
      compact_target: "0x19125a84",
      dao: "0xf425caf593c8a55b30298157a1e82a008268c5ad69669c0a0053d77b7f773307",
      epoch: "0x4a100b7003bb6",
      extra_hash: "0x76556ed7a190d76e6a0b3e3228b3fad8245f5788524395c2572a5558b2c05ebd",
      hash: "0x37e94be3578de5e36ed438dc2cb66b4d4040c7ae64c950cd2ae5c3634f6d5427",
      nonce: "0x98cc80e691b644de000000034a000500",
      number: "0x1406f40",
      parent_hash: "0xfb60582ee50c528ea97b8d1ab8af662f9f95bd7be0c84e848930a1f32050b920",
      proposals_hash:
        "0x0000000000000000000000000000000000000000000000000000000000000000",
      timestamp: "0x1a1d31e6061",
      transactions_root:
        "0x017e91aef7b69d1f4fc20ea3434e9ff30e6700e2e924dc3427b1f95f108c0083",
      version: "0x0",
    },
  ],
  testnet: [
    {
      compact_target: "0x1d06e481",
      dao: "0x2ece7d058d6f1f3d21c3c431b5ef25004bd65203a54d0903003eeeb73f670308",
      epoch: "0x708033100101d",
      extra_hash: "0x0000000000000000000000000000000000000000000000000000000000000000",
      hash: "0xff4f979d8ab597a5836c533828d5253021c05f2614470fd8a4df7724ff8ec5e1",
      nonce: "0x1f143c15e02af4fc12ec719e4e9c11ea",
      number: "0x4c4b40",
      parent_hash: "0xec5690bd8a815475acee01297c7bac8f1a490b38310c929e1bb5016ffdb39d4a",
      proposals_hash:
        "0x804b5ae1cdb27cc9d6d58b2e91d4e3d8e5f83c2fb046df51f45d84bb7ef89efa",
      timestamp: "0x18015ea129c",
      transactions_root:
        "0x73178192cfe1b8cc4ea2801ff7e94bdb3fc32d0b20bf52093c7a85eb50648f48",
      version: "0x0",
    },
    {
      compact_target: "0x1d090915",
      dao: "0x80361f791ea1e2462f4a4d8ae95227004345ad5c28491a05006ed83028dc9e08",
      epoch: "0x70801ef001af8",
      extra_hash: "0x5a5ab792ac29d1581e3ef82f9e2761115aa4b2b1181a9f39107a13dac318644e",
      hash: "0xf64c95cfa813e0aa1ae2e0e28af4723134263c9862979c953842511381b7d8c6",
      nonce: "0xc56b8c266b449ecc67d2d0013ae3950d",
      number: "0x989680",
      parent_hash: "0xb7eec5036f5e620327d8c2f4d9a2b4652522530e5de0210f6f9481b7c56ce44f",
      proposals_hash:
        "0x9e3d17f91b072577018ed7c245128b3b87de5bca51845ab50247952372da050f",
      timestamp: "0x189690213ff",
      transactions_root:
        "0xcd9792ba34554dd09865944508c23e59b6b6e83a946434d2e4b0d3a04130fc93",
      version: "0x0",
    },
    {
      compact_target: "0x1d0890d0",
      dao: "0x0c39dc60bf67a150bc2f88ae1cd128007d6c67fa08c09c0700e05e2280cded08",
      epoch: "0x708005f0027fe",
      extra_hash: "0x1b33740e7b87ecbb5f4210c898e0e7072514fdcc3d7bd74d9d6c70d3a23591be",
      hash: "0xa05ebcfd2f2a2b4bda1da4d48009eaab286d0511836c177fa49a605f242a2c4e",
      nonce: "0x5657f3a186ac5e11c71149d5cf06879c",
      number: "0xf42400",
      parent_hash: "0x574a175c9874d33503ec52d676df4443ee26bdecc6a67376a1be8c1a88d8152d",
      proposals_hash:
        "0xa70e398a3259b3d2cb665b1bffac7bff1d877e490bbcf6f7289cd4b6a93a917f",
      timestamp: "0x1949805991f",
      transactions_root:
        "0xd193ca0888efc7b57302621c0b18109e41b95f93060fdefab33f79528eea813b",
      version: "0x0",
    },
    {
      compact_target: "0x1d087aeb",
      dao: "0x0e3632fe970e2e5988c1ad163f742a00701b37e602f1950a007015470a758709",
      epoch: "0x708032700374b",
      extra_hash: "0xd344f665c711821a286cacf65c60d0fac85b10c75a1340473bc3a4303eeeb1f7",
      hash: "0xd622aab8b0a21341f0802e5720771419a34c69cb7d32e7f596d77e3f25236d38",
      nonce: "0x735bb6f55b3a1b1a010318dfee37bfe9",
      number: "0x15ef3c0",
      parent_hash: "0x49b820b51a188346af7aeb49e5949b4752b1965c2028ac736bc53bded472530c",
      proposals_hash:
        "0xa5440662edada9d5c7af7e6425fad726bb962582b9b6796ff15b6f6b4c15346e",
      timestamp: "0x1a1bc92cab5",
      transactions_root:
        "0xcbe8663be6b26dcf038c4560d43ac1b12d5baf29c5434ccc1b8ac6ed01b6ec7a",
      version: "0x0",
    },
  ],
};
