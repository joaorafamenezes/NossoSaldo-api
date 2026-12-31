# Changelog

## [2.1.0](https://github.com/joaorafamenezes/NossoSaldo-api/compare/api-v2.0.0...api-v2.1.0) (2026-12-31)


### Features

* adicionado categoria em lista, versionamento e releasenotes ([cbfedb9](https://github.com/joaorafamenezes/NossoSaldo-api/commit/cbfedb920c707aab3ad6212a04acf6a270196f84))
* adicionado categoria em lista, versionamento e releasenotes ([d1338c2](https://github.com/joaorafamenezes/NossoSaldo-api/commit/d1338c2c5fc4f6e6a72fb8ffb98ec0b779409afa))
* **cartao:** sugere vencimento com base no fechamento ([97ffaaf](https://github.com/joaorafamenezes/NossoSaldo-api/commit/97ffaafc3003734c4593cb553d40220cc48a7d7c))
* **cartao:** sugere vencimento com base no fechamento ([193b711](https://github.com/joaorafamenezes/NossoSaldo-api/commit/193b71126f2ddc841ae5266bfe31d7dee55c1b7e))
* divisao do dre entre realizada e projetada ([d2d0c28](https://github.com/joaorafamenezes/NossoSaldo-api/commit/d2d0c28339fb96696baea929ba737aba946b480b))
* divisao do dre entre realizada e projetada ([2d1896b](https://github.com/joaorafamenezes/NossoSaldo-api/commit/2d1896bf34e0978eff0d28d16cba34b639f7516c))
* exibe versao atual do softwae no frontend ([12c99a4](https://github.com/joaorafamenezes/NossoSaldo-api/commit/12c99a4a97d25780a64dbc143b21ee7ed2ca7330))
* exibe versao atual do softwae no frontend ([e9e5f30](https://github.com/joaorafamenezes/NossoSaldo-api/commit/e9e5f303de924b476f40986ad3fe31fcfb5a0aa9))
* **gasto:** suportar exclusao de recorrencias com escolha de escopo ([e91f5de](https://github.com/joaorafamenezes/NossoSaldo-api/commit/e91f5dea7fe99f5e738bbf10cb5c542c01131a58))
* **gasto:** suportar exclusão de recorrências com escolha de escopo ([7e92ed0](https://github.com/joaorafamenezes/NossoSaldo-api/commit/7e92ed039f66001240d2089d4ba83addeb0628c3))
* **ia:** Entrega E1 do assistente financeiro de IA na API ([6679f5a](https://github.com/joaorafamenezes/NossoSaldo-api/commit/6679f5a6a4c9d328e6e6e1e1ce0d3f83b834ce32))
* **ia:** Entrega E2 do assistente financeiro de IA na API ([d065a40](https://github.com/joaorafamenezes/NossoSaldo-api/commit/d065a40df45e900956de70ead2201e0b89818d94))
* **ia:** Entrega E3 do assistente financeiro de IA na API ([907805b](https://github.com/joaorafamenezes/NossoSaldo-api/commit/907805b43df1528d95b8fd1138e9e252db4c9060))
* **ia:** implementar Entrega E1 de seguranca, isolamento e consultas do assistente ([51d8ecf](https://github.com/joaorafamenezes/NossoSaldo-api/commit/51d8ecffbfca128f1485aa7c739ebb6ef7c5c2ec))
* **ia:** implementar escrita com previa, confirmacao, escopos e D11-B (E2) ([535f380](https://github.com/joaorafamenezes/NossoSaldo-api/commit/535f38021973b472df653c022220f8d2059c2a0d))
* **ia:** implementar persona, limite persistido, concorrencia e ajustes da entrega E3 ([4d75f8a](https://github.com/joaorafamenezes/NossoSaldo-api/commit/4d75f8a528b98cf38ea81afce0454055a36cb313))
* **perfil:** permitir upload, consulta e exclusão de foto de perfil ([4f21d2c](https://github.com/joaorafamenezes/NossoSaldo-api/commit/4f21d2cc191c27d54913fd462779b12e382afa0a))
* **relatorio:** adiciona projecao anual por competencia ([0eb3b85](https://github.com/joaorafamenezes/NossoSaldo-api/commit/0eb3b8510fcbba9927a20613d83313ee4c341fa2))
* **usuario:** permitir upload, consulta e exclusao de foto de perfil ([f7bfca8](https://github.com/joaorafamenezes/NossoSaldo-api/commit/f7bfca84baa36c90ec05bcc6c02bf1f009d918e2))


### Bug Fixes

* **ci:** use npm run migrate:deploy for postgres integration tests ([c38e3f5](https://github.com/joaorafamenezes/NossoSaldo-api/commit/c38e3f5783e9384cd1ef8b8007b93966f39efc30))
* **gasto:** editar um único registro de recorrência sem alterar os demais meses ([674ecdf](https://github.com/joaorafamenezes/NossoSaldo-api/commit/674ecdf916a1a96463428b538d859529600fae10))
* **gasto:** evitar violacao de constraint unica em THIS_AND_FUTURE com dataFimRecorrencia ([3ab468b](https://github.com/joaorafamenezes/NossoSaldo-api/commit/3ab468b77ef89ae617344eee0284967531012e21))
* **gasto:** preservar status e suportar edicao de ocorrencias virtuais em recorrencias ([cefd0f8](https://github.com/joaorafamenezes/NossoSaldo-api/commit/cefd0f8780220e706fd063f553fea4268fc0a3ea))
* **ia:** identificar cartao do parceiro por faturaId e exigir categoria na previa ([b857a0b](https://github.com/joaorafamenezes/NossoSaldo-api/commit/b857a0b0a5dda0dbe3d53fc94956c1b04c39b813))
* **ia:** preservar erro 504 e reforcar bloqueio de pedidos de segredos ([a040d50](https://github.com/joaorafamenezes/NossoSaldo-api/commit/a040d5089e113552e1aaa02c7ce837664ba13e0e))
* **recorrencia:** corrige persistencia ao quitar recorrencia virtual … ([0dd7d74](https://github.com/joaorafamenezes/NossoSaldo-api/commit/0dd7d743e2a29bcdcb60cfb3765c8d7eaf2e437f))
* **recorrencia:** corrige persistencia ao quitar recorrencia virtual sem recorrenciaPaiId ([68d76b8](https://github.com/joaorafamenezes/NossoSaldo-api/commit/68d76b8efc528094eb0921f927ba6161e5e7ef3e))
* **relatorio:** incluir a ocorrencia virtual da serie na projeção anual ([d0735a5](https://github.com/joaorafamenezes/NossoSaldo-api/commit/d0735a5894a35bee00cf4111ab241616e840ba28))
* **relatorio:** incluir a ocorrencia virtual da serie na projeção anual ([e354fad](https://github.com/joaorafamenezes/NossoSaldo-api/commit/e354fad2b8adae8bc2373225ebf3092312aba6fe))
* **tests:** mock projecaoRecorrenciaService no gastoService e amplia cobertura do recorrenciaService ([692210f](https://github.com/joaorafamenezes/NossoSaldo-api/commit/692210f9299fabeff5df5f2eb110523f418e6891))
