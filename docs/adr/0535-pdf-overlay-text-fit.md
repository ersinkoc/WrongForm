# ADR 0535 — PDF yerleşim alanında metni sığdır

Durum: Kabul edildi

## Bağlam

Var olan PDF üzerine yazılan alan, hizayı ve özgün sayfanın ayrılmış yerini korumalı.

## Karar

Metin puan cinsinden ölçülür. Küçültme, açık satır sonlarını koruyarak boyutu genişlik ve yüksekliğe uyarlar. Satırlama, mevcut boyutta sözcükleri satıra alır ve uzun sözcüğü karakter sınırında böler. Kırpma, mevcut boyutu ve satırları korur. Çizim her modda alan dikdörtgeni ile sınırlandırılır.

## Sonuçlar

Metin ayrılan alanın dışına taşmaz. Sol, orta ve sağ hizalama döndürülmüş sayfada da görünür sayfaya göre uygulanır.
