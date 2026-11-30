# 0021 — Eklenti bağlamının ömrü

Durum: Kabul edildi

## Bağlam

Eklenti, setup sırasında aldığı bir bağlamı veya metodu kapanıştan sonra elinde tutabilir. Manifest beyanı ile kurulum onayı farklı kaynaklardır.

## Karar

Bağlam kayıt işlemlerini setup süresiyle sınırlar. Host kapanıştan sonra bağlamı iptal eder. Bağlam erişimleri ve dışarı verilen metotlar bu ömrü kontrol eder. Yetki kontrolü bildirim ve onayı birlikte gerektirir.

## Sonuçlar

Kapanış callback'leri mevcut servisleri kullanabilir. Eski bağlamlar yeni setup sırasında kayıt değiştiremez.
