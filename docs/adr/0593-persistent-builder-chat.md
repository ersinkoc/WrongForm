# ADR 0593 — Builder sohbetini yeniden açma

Durum: Kabul edildi

## Bağlam

Builder sohbeti tarayıcı belleğinde tutulduğu için form yeniden açıldığında önceki görüşme kayboluyor.

## Karar

Kullanıcı oturumu formun güncel görüşmesini ve ETag'ini okur. Kalıcı sohbet `If-Match` ile o görüşme sürümünü seçer. Son altı tur model bağlamına eklenir. Eski başlıksız çağrılar tek seferlik kalır.

Tamamlanan tur, güncel erişim ve revizyon tekrar denetlenerek iki mesaj halinde yazılır. İlk yazı ve devam yazıları kuruluş, kullanıcı ve form kapsamındaki kısa kilitle sıralanır. Model isteği sırasında veritabanı kilidi tutulmaz. Başarısız veya iptal edilen tur kaydedilmez.

## Sonuçlar

Görüşme 200 mesaj içerir. Kaydedilen asistan yanıtı 24.000 karakterle sınırlıdır. Geçmişte araç çağrıları ve öneri işlemleri saklanmaz. Metin bulunmadığında doğrulanmış önerinin özeti cevap olarak saklanır.
