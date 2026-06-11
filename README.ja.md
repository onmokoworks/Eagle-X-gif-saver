# Eagle GIF Saver for X

日本語 | [English](README.md)

**Alt + 右クリック**でGIFを[Eagle](https://eagle.cool/)へ保存するChrome/Edge向けManifest V3拡張です。Eagle公式ブラウザ拡張を有効にしたまま併用できます。

X.com/Twitterの「GIF」は、元のGIFファイルではなく `video.twimg.com/tweet_video/...mp4` のMP4ループとして配信されます。この拡張は、そのMP4ループをページ内でGIFへ再変換してEagleのローカルAPIへ送ります。

## 特徴

- **Alt + 右クリックで保存**: Eagle公式拡張はそのまま使い、GIF保存だけこの拡張に任せられます。
- **X.comのGIF対応**: MP4として配信されるX/TwitterのGIFループを実GIFへ変換します。
- **通常動画の判定**: X.comの普通の動画はGIFとして保存しません。
- **ソースURL保持**: 保存したEagleアイテムにツイートURLを記録します。
- **直接GIF URL対応**: `.gif`、Giphy、Tenorなどは直接保存します。

## 必要なもの

- [Eagle](https://eagle.cool/) がインストール済みで起動していること。
- EagleのローカルAPI `http://localhost:41595` が使えること。
- Chrome、EdgeなどのChromium系ブラウザ。

## GitHub Releasesからインストール

1. [Releases](../../releases) を開きます。
2. `eagle-gif-saver-for-x-vX.Y.Z.zip` をダウンロードします。
3. ZIPを展開します。
4. `chrome://extensions` または `edge://extensions` を開きます。
5. **デベロッパーモード**を有効にします。
6. **パッケージ化されていない拡張機能を読み込む**から、`manifest.json` が入っている展開後フォルダを選びます。

更新後は、開いているX.comタブも再読み込みしてください。

## ソースからインストール

```bash
git clone https://github.com/<you>/eagle-gif-alt-saver.git
cd eagle-gif-alt-saver
```

その後、`chrome://extensions` からこのフォルダを「パッケージ化されていない拡張機能」として読み込みます。

## 使い方

- GIFの上で **Altを押しながら右クリック** するとEagleへ保存します。
- X.comでは、対象のGIFを一度再生してページ上に `<video>` がある状態にしてから Alt + 右クリックしてください。
- X.comの通常動画は自動的に無視します。

## 設定

拡張のポップアップから設定できます。

| 項目 | 初期値 | 説明 |
| --- | --- | --- |
| Tags | `gif` | Eagleアイテムへ付けるタグ。カンマ区切りです。 |
| Eagle folder ID | 空 | 空欄ならライブラリのルートへ保存します。 |
| Only save URLs that look like GIFs | on | MP4プレビューの誤保存を防ぎます。 |
| Convert X.com (Twitter) MP4 loops to GIF | on | X.comのMP4ループをGIFへ変換します。 |
| Require Alt + right-click | on | Altなしの右クリックではEagle公式メニューを使えます。 |
| Block right-click menu on X.com | off | 保存時にX.comの右クリックメニューを隠します。 |
| Enable saving on non-X.com sites | off | X.com/Twitter以外の汎用GIF保存を有効にします。 |

## パッケージ作成

リリース前に次を実行します。

```powershell
./scripts/package-extension.ps1
```

ZIPは `dist/` に作成されます。

GitHub Releaseを作るには、`manifest.json` のversionを更新してコミットし、同じ番号のタグをpushしてからZIPを添付します。

```powershell
git tag v0.9.6
git push origin main
git push origin v0.9.6
gh release create v0.9.6 dist/eagle-gif-saver-for-x-v0.9.6.zip --title "Eagle GIF Saver for X v0.9.6" --notes-file dist/release-notes.md
```

タグと `manifest.json` のversion一致は、次のようにローカルで確認できます。

```powershell
$env:GITHUB_REF_NAME = "v0.9.6"
./scripts/package-extension.ps1 -VerifyTag
Remove-Item Env:GITHUB_REF_NAME
```

## ライセンス

MIT。バンドルしているGIFエンコーダー（`src/vendor/gifencoder.js`）はpublic-domainのjsgif / Kevin Weiner AnimatedGifEncoder系譜に由来します。
