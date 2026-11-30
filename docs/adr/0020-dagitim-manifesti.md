# 0020 — Dağıtım manifesti

Durum: Kabul edildi

## Bağlam

Kaynak manifest vld şeması ve kaynak entry yolları taşıyabilir. Kernel paketleyicinin ürettiği JSON'u, eklenti kodu çalışmadan önce doğrular.

## Karar

Dağıtım manifesti dört sabit bundle dosyası ve entry başına SHA-256 SRI değeri kullanır. Yayımlanan config açıklaması JSON Schema'dır. Yetki ve güven seviyesi kurulum kaydından doğrulanır.

## Sonuçlar

Kernel ile eklenti CLI'ı aynı dağıtım biçimini kullanır. @oxog/plugin 1.0.3 grafiği eklenti adlarıyla çözer. Sürüm kısıtı değerlendirme yeteneği @oxog/plugin'e eklenmek üzere kaydedildi. P1-T07'nin sürüm uyumu bu ayrı doğrulamayı gerektirir.
