# ADR 0854 — SCIM 2.0 protokol sözleşmesi

Durum: Kabul edildi

## Bağlam

Dizin istemcisine RFC 7643 ve RFC 7644 biçiminde, sınırlı ve açıkça doğrulanan kullanıcı ve grup girdileri sunulur.

## Karar

SCIM eklentisinde gövdeyi ve liste parametrelerini doğrula. Kullanıcı adı kuruluş e-postasıdır. Filtre, kaynak türüne göre bir metin eşitliğine indirgenir. Sayfalama bir tabanlıdır. PATCH işlemleri yerel tip olarak çözümlenir. Bilinmeyen yollar ve desteklenmeyen işlemler SCIM hata şemasıyla reddedilir. Ağ, veri deposu ve rol güncellemesi eklenti protokol şemalarında bulunmaz.

## Sonuçlar

Dizin girdisi, sonraki aşamanın kuruluş kapsamlı kayıt işlemlerine doğrulanmış değerler olarak geçer.
