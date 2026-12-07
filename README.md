# 开放展场 · Open Studio

一个可以在教室局域网运行的作品展。学生提交作品链接或文件，填写作品名字和昵称，展场就会为这件作品生成一张昵称封面。老师可以提前打开投屏页，让新投稿陆续出现在大屏上。

[打开线上课堂，提交作品或逛逛](https://open-studio-classroom.pages.dev/)

双击下载包里的 `public/index.html` 也会打开这个线上课堂，显示同一批学生作品。要在教室局域网使用自己的作品库，可以按下面的步骤启动本机服务。

![开放展场首页，提供链接投稿、文件投稿和直接逛展入口](docs/open-studio.png)

## 快速开始

在讲台电脑安装 Node.js 20 或更高版本，在项目目录运行下面的命令。

```sh
npm start
```

项目使用 Node.js 内置模块，可省去 `npm install`。服务启动后可以打开以下页面。

| 入口 | 本机地址 |
| --- | --- |
| 学生投稿，也可选“我就逛逛”直接参观 | [学生首页](http://localhost:4178/) |
| 教师投屏 | [课堂展场](http://localhost:4178/?view=gallery) |
| 直接查看老师范例 | [老师范例](http://localhost:4178/?view=gallery&index=teachers) |

**让学生用自己的设备加入。** 保持服务运行，将终端输出的教室网络 `LAN` 地址发给学生。学生连接同一局域网，在浏览器打开这个地址。教室网络和讲台电脑的防火墙需允许设备访问该端口。

## 展场怎么用

- **投稿与编辑**　支持网页链接，也支持 Word、PPT、图片、视频等文件。学生可用投稿时的浏览器打开“我的作品管理”，修改标题、昵称、链接或替换文件。作品归属由当前站点的 Cookie 识别。
- **参观与投屏**　从首页点“我就逛逛”即可进入卡片展场。在“学生作品”和“老师范例”之间切换，点卡片打开作品。浏览器支持的视频和音频可以直接播放。展场每 5 秒检查一次新投稿。
- **按日期找作品**　学生作品按北京时间的投稿日期分组，最近的日期排在最前面。用“投稿日期”菜单可以只看某一天的作品。
- **求教程**　在“老师范例”里，点击作品旁的爱心一次，该作品的次数就加一。全班共享计数，老师可以据此挑选下一次讲解的作品。

## 保存数据与分班

运行 `npm start` 时，默认作品库位于 `data/`。`works.json` 保存投稿资料，`uploads/` 保存上传的原文件，`tutorial-requests.json` 保存各个老师范例的求教程次数。备份时复制整个数据目录即可。

`HOST` 指定监听地址，默认 `0.0.0.0`。`PORT` 指定端口，默认 `4178`。为另一节课指定独立的 `DATA_DIR`，即可使用单独的作品库。下面的命令适用于 macOS 和 Linux。

```sh
DATA_DIR="./data/class-02" npm start
```

## Cloudflare 部署

线上课堂使用 Pages 提供网页、D1 保存投稿信息和求教程次数、SQLite Durable Objects 保存学生上传的文件。更新网页版本时继续绑定同一个数据库和文件存储 Worker，就能保留已提交的作品。本机和线上课堂各自使用独立的作品库。学生需要使用投稿时的线上网址和浏览器来编辑自己的作品。

在自己的 Cloudflare 账号发布时，准备 Node.js 22.12 或更高版本并运行 `npm install` 和 `npx wrangler login`。用 `npx wrangler d1 create open-studio-classroom --location apac` 创建自己的数据库，把返回的 ID 填入项目根目录的 `wrangler.jsonc` 和 `cloudflare/storage-worker.jsonc`。在 Pages 创建一个使用 `main` 生产分支的新项目，将根配置的 `name` 改为自己的 Pages 项目名。首次使用 Workers 的账号先在控制台开通免费 Workers 子域名。

```sh
npx wrangler d1 execute DB --remote --file cloudflare/schema.sql
npx wrangler d1 execute DB --remote --file cloudflare/migrations/0002_upload_sessions.sql
npx wrangler deploy --config cloudflare/storage-worker.jsonc
npm run build:cloudflare
npx wrangler pages deploy .cloudflare-dist --branch main
```

部署工具只打包网页、范例和运行代码。运行 `node cloudflare/import-data.mjs --dry-run` 可核对本地作品数、文件数和计数项；使用 `--remote` 可导入已有链接作品和求教程次数。脚本会保留目标端已有的记录。在 Durable Objects 模式下，含本地上传文件的作品库需要单独迁移原件，脚本会在写入前提示。

云端文件按片上传，容量受所在账号的存储额度约束。Cloudflare 免费方案的 Durable Objects 总存储额度为 5 GB，由该账号下的所有项目共享。[Cloudflare 存储额度说明](https://developers.cloudflare.com/durable-objects/platform/limits/)

## 更换老师范例

编辑 [范例列表](public/samples.js) 中的 `examples`。每项依次填写唯一 ID、作品名、作品地址、类型、封面文件名和封面宽高比（宽 ÷ 高）。网页类型填 `link`，视频填 `video`。把对应的封面放入 [teacher-covers](public/assets/teacher-covers/)。随项目提供的视频可放在 `public/assets/`，作品地址使用 `/assets/文件名`。

更详细的讲台操作步骤见[课堂使用说明](课堂使用说明.md)。

## 许可

项目代码采用 [MIT 许可证](LICENSE)。随项目收录的老师范例、作品截图和视频，其权利归各自创作者所有。
