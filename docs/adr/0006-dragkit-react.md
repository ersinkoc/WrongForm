# 0006 — React sürükle-bırak

Durum: Kabul edildi

## Bağlam

@oxog/dragkit 1.0.1 React adaptörü iç içe sıralama bağlamlarını, odaklanabilir tutamaçları ve `grid` stratejisini kaydediyor. Space tuşu varsayılan davranışı durduruyor, sürükleme olayı başlatılmıyor. Adaptör, eksen hesabında grid'i dikey sıralama gibi ele alıyor. Vanilla çekirdek klavye ve iç içe sıralama eklentileri sunuyor.

## Karar

Klavye eklentisinin React adaptörüne bağlanması, iç içe konteynerler arası taşıma ve iki eksenli grid sıralaması @oxog/dragkit'e eklenecek. Klavye ile alıp bırakma `Space` veya `Enter`, iptal `Escape` ile çalışır. Ok tuşu, o yöndeki en yakın uygun hedefi seçer. Odağı sürüklenen öğede tutar ve aynı sağlayıcının bırakma olayını üretir. Pointer ile taşıma ve grid yer değiştirme etkisi ayrıca sınanır.

React sağlayıcısı varsayılan pointer hedefini gerçek bırakma koordinatlarından seçer. İç içe uygun hedefler örtüştüğünde en içteki hedef seçilir. Grid önizlemesi her öğeyi komşu yuvanın satır ve kolonuna taşır. Önizleme kaymaları hedef yuvalarını değiştirmez.

## Sonuçlar

Klavye ve pointer kabulü Chromium'da ayrı ayrı ölçülür. Üçüncü taraf koordinatları yerine tarayıcıdaki gerçek eleman geometrisi kullanılır.

Klavye kabulü `0fccc77` kaynak commit'inden yeniden üretilebilen MIT lisanslı DragKit `1.0.2` arşiviyle geçti. Chromium iki eksende hareketi, iç içe listeye bırakmayı, iptali, odak korunumunu ve sağlayıcı izolasyonunu doğruladı.

DragKit `1.0.3` arşivi `a6e1d34` kaynak commit'inden bayt düzeyinde yeniden üretildi. Gerçek Chromium pointer olayları iç içe listeye giriş ve çıkışı, kendi alt ağacına bırakma reddini ve grid önizlemesinin iki eksende kaymasını doğruladı. Klavye hareketinde de grid yuvaları sabit kaldı. ESM ve CommonJS girişleri React 19 ile katı NodeNext doğrulamasından geçti. React adaptörü 8,64 KiB gzip ölçüldü ve paket bütçesi 9 KiB olarak güncellendi.
