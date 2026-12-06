<p align="center">
  <img src="build/icon.png" width="96" height="96" alt="Glintshot logosu">
</p>

<h1 align="center">Glintshot</h1>

<p align="center">
  Ekran görüntüsü, işaretleme, ekran kaydı ve dahili video editörü.<br>
  Windows, macOS ve Linux için ücretsiz ve açık kaynak.
</p>

<p align="center"><a href="README.md">English</a> · <b>Türkçe</b></p>

<p align="center">
  <img src="docs/screenshots/home.png" alt="Glintshot ana ekranı" width="860">
</p>

## Özellikler

**Yakalama**
- Bölge, pencere ve tam ekran yakalama. Farklı ölçeklemeli çoklu monitörlerde doğru piksel boyutu verir.
- Dondurulmuş ekranda büyüteç, renk kodu, canlı boyut etiketi, tutamaçlar ve ok tuşlarıyla ince ayar
- Her iş akışı için genel kısayol: yakala ve kopyala, yakala ve dosya yolunu kopyala, yakala ve düzenle, yakala ve kaydet
- Özelleştirilebilir dosya adı şablonu, PNG/JPG/WebP çıktı ve kalite ayarı

**İşaretleme**
- Dikdörtgen, elips, ok, çizgi, kalem, fosforlu kalem, metin, numaralı adım, spot ışığı
- Gerçek **bulanıklaştırma** ve **pikselleştirme**: yarı saydam kutu değil, pikseller gerçekten gizlenir.
- Tahribatsız kırpma, geri al/yinele, yakınlaştırma, çoklu seçim, çoğaltma, katman sırası
- Panoya kopyalama veya PNG/JPG/WebP olarak kaydetme

**Kayıt**
- Bölgeyi ya da tüm ekranı **MP4** veya **GIF** olarak kaydetme
- Mikrofon ve sistem sesi (sistem sesi Windows'ta), geri sayım, duraklat/devam
- Kontrol çubuğu ve bölge çerçevesi kayda girmez.

**Video düzenleme**
- Çok katmanlı zaman çizelgesi: video, görsel, metin, şekil, ses/müzik ve altyazı katmanları; film şeridi ve ses dalgası görünümü
- Kesme, bölme, kırpma, boşluğu kapatarak silme, kopyala/yapıştır, mıknatıslı hizalama, işaretçiler, geri al/yinele, klip başına hız (0,25×–4×) ve kadraj kırpma
- Konum, ölçek, döndürme, opaklık, ses düzeyi ve efekt miktarı için **ana kare animasyonu** ve yumuşatma eğrileri
- 14 **geçiş** (çapraz geçiş, karartma, kaydırma, silme, yakınlaştırma…) ve 10 **efekt** (bulanıklık, renk, vinyet…), ayrıca bulanıklaştırma/pikselleştirme bölgeleri
- Giriş/çıkış animasyonlu **hazır metin şablonları** (başlık, alt yazı bandı, açıklama, vurgu)
- **Ses miksajı**: klip ve katman ses düzeyi, sessiz/solo, ses geçişleri, konuşma sırasında müziği otomatik kısan **ducking**
- **Altyazı**: elle yazma, SRT/VTT içe ve dışa aktarma ya da cihaz üzerinde çalışan konuşma modeliyle (Whisper; bir kez indirilir, sonra çevrimdışı çalışır) **otomatik altyazı**
- **Ekran kaydı cilası**: kaydedilen imleci izleyen otomatik yakınlaştırma, gradyan/görsel arka plan, kenar boşluğu, yuvarlak köşe ve gölge, isteğe bağlı webcam katmanı
- Otomatik kayıt ve kurtarmalı proje dosyaları (`.glint`); önizlemede gördüğünüz, dışa aktarılanla aynıdır (MP4, WebM, GIF)

**Her yerde**
- 16 dil, açık ve koyu tema
- Tüm çekimlerin tutulduğu kitaplık, sistem tepsisi simgesi ve başlangıçta çalışma (Windows kurulumunda "Windows başladığında Glintshot'ı aç" seçeneği)

## İndirme

[Son sürüm](https://github.com/mucahitusta/glintshot/releases/latest) sayfasından platformunuza uygun dosyayı indirin. Windows için `.exe`, macOS için `.dmg`, Linux için `.AppImage`, `.deb` veya `.rpm` dosyası var.

> Sürümler henüz imzalı değil. Windows'ta SmartScreen uyarısı çıkarsa "Ek bilgi → Yine de çalıştır" deyin. macOS'ta ilk açılışta uygulamaya sağ tıklayıp **Aç**'ı seçin.

## Varsayılan kısayollar

macOS'ta <kbd>Ctrl</kbd> yerine <kbd>⌘</kbd> kullanılır. Tümü **Ayarlar → Kısayollar** bölümünden değiştirilebilir.

| İşlem | Kısayol |
|---|---|
| Bölgeyi yakala ve kopyala | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>1</kbd> |
| Bölgeyi yakala ve dosya yolunu kopyala | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>2</kbd> |
| Bölgeyi yakala ve düzenle | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>3</kbd> |
| Bölgeyi yakala ve kaydet | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>4</kbd> |
| Tam ekranı yakala | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>5</kbd> |
| Pencereyi yakala | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>6</kbd> |
| Bölgeyi kaydet | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>7</kbd> |
| Tam ekranı kaydet | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>8</kbd> |
| Kaydı durdur | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>9</kbd> |
| Glintshot'u aç | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>0</kbd> |

## Platform notları

- **macOS:** Uygulama **Ekran Kaydı** izni ister (Sistem Ayarları → Gizlilik ve Güvenlik).
- **Linux (Wayland):** Yakalama ve kayıt masaüstü portalı üzerinden yapılır, bu yüzden masaüstünüz kendi seçicisini gösterebilir. Genel kısayollar bileşikleyiciye bağlıdır. Linux'ta sistem sesi kaydedilemez.

## Kaynaktan derleme

```bash
git clone https://github.com/mucahitusta/glintshot.git
cd glintshot
pnpm install
pnpm dev
pnpm dist:win   # veya dist:mac / dist:linux
```

## Lisans

[MIT](LICENSE)
