// 功能与内核之间唯一的缝：把内核成员绑回原来的名字 ✓ 这样 4000 行里的调用点一个都不用改
const fs = k.fs
const policy = k.policy
const { joinPath, baseName, slugify, err } = k.utils
const { httpJson, httpError, httpReadBody, httpReadJson } = k.http
const docsDir = k.paths.docsDir
const docsDirBase = k.paths.docsDirBase
const fallbackDocsDir = k.paths.fallbackDocsDir
const getRoot = k.paths.getRoot
const setRoot = k.paths.setRoot
