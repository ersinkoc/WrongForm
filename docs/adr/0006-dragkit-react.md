# 0006 — React sürükle-bırak

Durum: Önerildi

## Bağlam

@oxog/dragkit 1.0.1 React adaptörü iç içe sıralama bağlamlarını, odaklanabilir tutamaçları ve `grid` stratejisini kaydediyor. Space tuşu varsayılan davranışı durduruyor, sürükleme olayı başlatılmıyor. Adaptör, eksen hesabında grid'i dikey sıralama gibi ele alıyor. Vanilla çekirdek klavye ve iç içe sıralama eklentileri sunuyor.

## Karar

Klavye eklentisinin React adaptörüne bağlanması, iç içe konteynerler arası taşıma ve iki eksenli grid sıralaması @oxog/dragkit'e eklenecek. Klavye ile alıp bırakma `Space` veya `Enter`, iptal `Escape` ile çalışır. Ok tuşu, o yöndeki en yakın uygun hedefi seçer. Odağı sürüklenen öğede tutar ve aynı sağlayıcının bırakma olayını üretir. Pointer ile taşıma ve grid yer değiştirme etkisi ayrıca sınanır.

## Sonuçlar

Klavye ve pointer kabulü Chromium'da ayrı ayrı ölçülür. Üçüncü taraf koordinatları yerine tarayıcıdaki gerçek eleman geometrisi kullanılır.

Klavye kabulü `0fccc77` kaynak commit'inden yeniden üretilebilen MIT lisanslı DragKit `1.0.2` arşiviyle geçti. Chromium iki eksende hareketi, iç içe listeye bırakmayı, iptali, odak korunumunu ve sağlayıcı izolasyonunu doğruladı. ESM ve CommonJS girişleri React 19 ile katı NodeNext doğrulamasından geçti. Pointer ve grid yer değiştirme P1-T01c kapsamında açık.
