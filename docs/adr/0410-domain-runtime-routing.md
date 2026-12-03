# ADR 0410 — Doğrulanmış host üzerinde form açma

Durum: Kabul edildi

## Bağlam

Özel host, tenant seçimini yönetim oturumu ya da URL'de kullanıcı tarafından verilen tenant slug'ı yerine doğrulanmış hostname üzerinden yapar.

## Karar

Ters vekil sunucuya asıl Host değerini iletir. Ana kurulum adresi ve yapılandırmadaki temel adres mevcut yolları kullanır. Diğer adresler doğrulanmış ve arşivlenmemiş alan adıyla eşleşir. İşleyici, HTTP isteğindeki forwarded host başlıklarını tenant seçimi için kullanmaz.

Özel hosttaki kısa form adresi aynı tenant'ın genel form yoluna eşlenir. Runtime belgesi, geçerli tenant ve form yolunu içeren sunucu metadatasıyla açılır. Başka tenant'ın uzun yolu ve bilinmeyen host 404 alır. Yönetim adresi ana kurulumun yönetim girişine yönlendirilir.

## Sonuçlar

Özel host çözümü, ek bir yönetim oturumu açmaz. Kurulum rotaları, dolduran API'si ve imzalı medya için tenant kapsamı uygulandıktan sonra birlikte etkinleştirilir.
