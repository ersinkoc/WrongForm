# 0220 — Yayımlanan tarayıcı eklenti paketlerini küçült

Durum: Kabul edildi

## Bağlam

Biçimli metin, tarayıcı alan paketine büyük bir React düzenleyicisi ekledi. Dağıtım çıktısının boyutu form düzenleyicisinin ilk açılışını etkiliyor.

## Karar

- Eklenti derleme komutu tarayıcı girişlerini üretim koşullarıyla çözer ve küçültür. Sunucu modülü mevcut Node derlemesini kullanır.
- `wrongform-plugin dev` kolay izlenebilir geliştirme çıktısı için `--development` kullanır. Bayrak tarayıcı modülünü geliştirme koşullarıyla ve küçültmeden üretir.
- Dağıtım manifesti her kipte çıkmış baytların SHA-256 değerini taşır. Yasal bildirim yorumları küçültülen çıktının sonunda kalır.

## Sonuçlar

Yayınlanan tarayıcı modülleri daha az veri aktarır. Eklenti sınırları ve yükleme izinleri mevcut sözleşmeyi kullanır.
