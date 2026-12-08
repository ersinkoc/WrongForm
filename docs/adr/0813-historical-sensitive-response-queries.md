# ADR 0813 — Eski yayınların hassas alanlarını sorgulardan koru

Durum: Kabul edildi

## Bağlam

Bir alan sonraki yayında açık hale geldiğinde gelen kutusu eski ve yeni yanıtları aynı alan anahtarıyla sorgular. Tarihsel hassasiyet bu sorgularda korunmalıdır.

## Karar

Formun yayınlarından herhangi birinde hassas olan yanıt anahtarı filtre, sıralama ve hücre projeksiyonundan çıkarılır. Yayınlarından birinde hassas e-posta alanı varsa formun türetilmiş yanıtlayan e-posta sütunu toplu sorgularda kullanılmaz.

Eski görünüm ve dışa aktarma isteklerinde bulunan hassas görüntüleme sütunları atlanır. Hassas filtre veya sıralama isteği reddedilir. Yanıt ayrıntısı özgün yayın şemasına ve güncel yetkiye göre hassas erişim sunar.

## Sonuçlar

Gelen kutusu, kaydedilen görünümler ve toplu seçimler ortak sorgu kataloğunu kullanır. Eski hassas alanlar formun yeni yayınıyla açığa çıkmaz.
