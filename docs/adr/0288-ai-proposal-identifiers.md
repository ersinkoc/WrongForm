# ADR 0288 — AI önerilerinde geçici kimlikler

Durum: Kabul edildi

## Bağlam

Sağlayıcının araç şemasından geçerli işlemleri öğrenmesi gerekir. Yeni düğümler ve sayfalar, taslağa yazılmadan birbirine bağlanabilmeli.

## Karar

Araç JSON Schema’sı editörün VLD işlem şekillerinden türetilir. AI alt girişi bu şemayı normal editör paketine yüklemez. Yeni düğüm ve sayfa kimlikleri aynı grupta benzersiz `$new:<etiket>` değerleri olur. Mevcut hedefler normal kimliklerle gösterilir. Çözümleyici üyeliği, türü ve tekilliği denetler. Üretilen işlemler normal Op şemasından tekrar geçer.

Çözümleme yapısal kimlikleri kapsar. İfade ve metin değerleri olduğu gibi kalır. `form.restore` yayımlanmış sürüm geri yükleme rotasına aittir.

## Sonuçlar

Model taslakta var olan kimlikleri yeni nesneye atayamaz. Öneri gerçek kimlikli ve normal işlem biçimindedir. Taslağa yazma kullanıcı onayıyla normal işlem servisinde yapılır.
