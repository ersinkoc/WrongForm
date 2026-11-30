# 0004 — ICU mesajları

Durum: Önerildi

## Bağlam

@oxog/i18n 0.1.2 dil geçişini ve fallback'i destekliyor. ICU eklentisi basit `count` ve `gender` örneklerini işliyor. Genel değişken adları ve Lehçedeki `few` gibi dile özgü çoğul kategorileri çalışmıyor.

## Karar

Uygulama mesajlarında şartnamedeki ICU biçimi korunur. Genel `plural` ve `select` desteği @oxog/i18n'e eklenecek.

## Sonuçlar

Tam ICU desteği, ilgili paket yayımlandığında gerçek uygulama mesajlarıyla yeniden ölçülecek.
