# ADR 0344 — Dolduranın kayıtlı taslağından eki çıkarma

Durum: Kabul edildi

## Bağlam

E-posta bağlantısıyla açılan taslak kalıcı dosya kimliğini içerir. Tarayıcı, ilk aktarımın geçici adresini taşımaz. Eki kaldırınca alanın ve oturumun kotası yeniden kullanılabilmelidir.

## Karar

`DELETE /api/public/v1/sessions/:id/attachments/:fileId` aynı dolduran bearer kanıtını ister. Yalnız bu oturuma bağlı `clean`, `quarantined` veya daha önce kaldırılmış dosyayı bulur. Sonuç `204` olur. Başka oturum, submission veya sahip türü `404` döndürür.

Oturum satırı ve açık tenant koşulları, ek kaldırmayı gönderim ve aktarım yazmalarıyla sıralar. İşlem dosyayı `deleted` olarak işaretler ve kota rezervasyonunu boşaltır. Bu görev fiziksel dosya veya kayıt silmez.

## Sonuçlar

Dolduran, başka tarayıcıda devam ettiği taslaktan eki kaldırıp yeni dosya ekleyebilir. Ağ hatasından sonra aynı kaldırma isteği güvenle yinelenebilir.
