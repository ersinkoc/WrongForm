# ADR 0379 — Gelen kutusu eklenti eylemlerinin çalıştırılması

Durum: Kabul edildi

## Bağlam

Etkin eklentiler bir ya da birden çok yanıt için gelen kutusu eylemi tanımlayabilir. Eylem, seçimi yapan üyeye ve formun çalışma alanına bağlıdır.

## Karar

Eklenti eylemi manifestte beyan edilen kayıt altyapısından kurulur. Geçerli eylem adı, etiket, ikon, izin ve tekli veya toplu kapsam taşır. Sunucu yalnız etkin eklentilerin kullanıcının çalıştırabileceği eylemlerini listeler.

Çalıştırma isteği formu, en çok 200 yanıt kimliğini ve tekli ya da toplu modu taşır. Her kayıt aynı etkin formda ve tenant içinde doğrulanır. Eylem bildirdiği VLD parametre şeması ve kendi korumalı sunucu bağlamıyla çağrılır. Çağrıdan önce çalışma alanı izinleri okunur ve form kapsamı doğrulanır.

## Sonuçlar

Yeniden yüklenen eklentinin eski bağlamı yürütmeye kapalıdır. Eklentiye seçilen yanıt kimlikleri ve doğrulanmış parametreler verilir.
