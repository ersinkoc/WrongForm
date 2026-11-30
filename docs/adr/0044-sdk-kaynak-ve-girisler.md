# 0044 — SDK kaynak manifesti ve girişleri

Durum: Kabul edildi

## Bağlam

Eklenti yazarı kaynak manifestte vld şeması ve TypeScript giriş yolları kullanır. Kernel dağıtım aşamasında JSON Schema, ESM dosya yolları ve integrity kaydı okur.

## Karar

SDK'nın kaynak tanım yardımcıları verilen değer ve setup fonksiyonlarını tam tipiyle döndürür. Paketleme dağıtım biçimini üretir ve kernel onu vld ile doğrular. İstemci giriş noktası tarayıcı ortamlarına yönelik deklarasyonları açar.

## Sonuçlar

Manifest literal değerleri şablonlar ve derleme için korunur. İstemci girişi sunucu setup yardımcısını yüklemez.
